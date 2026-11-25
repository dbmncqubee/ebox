import { Fragment, useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { ChevronRight } from 'lucide-react'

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
import { PlacePeopleTab } from '@/components/networks/place-people-tab'
import { PointComputers, PointWorkers } from '@/components/networks/point-work'
import { SettingsHeader } from '@/components/networks/settings-header'
import { StaffHoursSection } from '@/components/networks/work-hours-section'
import { NotFound } from '@/components/not-found'
import { Button } from '@/components/ui/button'
import { DialogSlots } from '@/components/ui/dialog'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useNetwork } from '@/hooks/use-networks'
import { canSeeJournal, useJournalUnread } from '@/lib/journal'
import { archiveLocation, can, canCreateIn, canNetwork, deleteLocation, deleteNetwork, locationTotal, soloOf } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { prroOf } from '@/lib/prro'
import { networkPath, networksPath, pointsPath, settingsPath } from '@/lib/routes'
import { settingsMenuOf } from '@/lib/settings-menu'

const saved = () => showNotice({ title: 'Збережено' })

/** Розділи мережі блоками: key → [{ title, text, content }]. Люди, точки, журнал і архів — свої сторінки. */
const SECTIONS = {
  general: (network) => [
    {
      title: locationTotal(network) === 1 ? 'Назва й вид' : 'Назва',
      text: 'Так мережу бачать працівники в лівій панелі.',
      content: <NetworkGeneralTab key={`${network.name}:${network.asNetwork}`} network={network} onSaved={saved} />,
    },
    { title: 'Видалити мережу', text: 'Разом із товарами, залишками, працівниками й налаштуваннями.', content: <DeleteNetwork network={network} /> },
  ],
  hours: (network) => [{ title: 'Спільний графік', text: 'Поза графіком працівник лише переглядає. Свій графік людині — у «Працівниках», «Що бачить і може».', content: <StaffHoursSection network={network} /> }],
  cash: (network) => [{ title: 'Каси з податкової', text: 'Каси приходять із кабінету ДПС за ключем КЕП. На кожен магазин — щонайменше одна.', content: <NetworkCashTab network={network} /> }],
  discounts: (network) => [
    canNetwork(network, 'productGroups') && { title: 'Знижки', text: 'Скільки можна знизити на касі. Для груп товарів — «Товари», «Групи».', content: <NetworkDiscountsTab network={network} /> },
    canNetwork(network, 'bonuses') && { title: 'Бонуси', text: 'Скільки бонусів покупець отримує за чек.', content: <NetworkBonusTab key={JSON.stringify(network.bonusProgram ?? null)} network={network} /> },
  ],
  currencies: (network) => [
    { title: 'Валюти', text: 'Ціни й закупівля в іншій валюті перераховуються в гривню за курсом.', content: <NetworkCurrenciesSection network={network} /> },
    soloOf(network)?.kind !== 'warehouses' && { title: 'Заокруглення', text: 'Готівка на касі й ціни, перераховані за курсом.', content: <NetworkRoundingTab network={network} /> },
  ],
  print: (network) => [{ title: 'Шаблони', text: 'Етикетки й цінники, вигляд чека та Z-звіту — спільні для всієї мережі.', content: <NetworkPrintTab network={network} /> }],
}

/**
 * Налаштування мережі — сторінками на всю ширину (рішення власника 2026-11-25; порядок розділів — lib/settings-menu, як у Shopify й Discord).
 * ПК (від 1280px): список розділів — у лівій панелі (app-menu SettingsNav), тут — сам розділ; вужче — спершу список на весь екран.
 * Розділ — блоки через лінію: ліворуч назва й пояснення, праворуч — поля. Є незбережене — внизу панель «Скасувати / Зберегти».
 */
export function SettingsPage() {
  const { networkId, section, kind, itemId } = useParams()
  const network = useNetwork(networkId)
  const roomy = useMediaQuery('(min-width: 1280px)')
  const groups = settingsMenuOf(network)
  const items = groups.flatMap((g) => g.items)
  const point = network && (kind === 'stores' || kind === 'warehouses') ? network[kind].find((x) => x.id === itemId) : null
  const current = point ? (items.find((x) => x.key === 'points' || x.key === 'point') ?? null) : section && SECTIONS[section] ? (items.find((x) => x.key === section) ?? null) : null
  const title = current ? (point && current.key === 'points' ? point.name : current.label) : 'Налаштування мережі'
  const key = point ? `${kind}:${itemId}` : section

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
    // ПК — одразу перший розділ; телефон і планшет — список
    if (section || kind || roomy || items.length === 1) return <Navigate to={roomy || items.length === 1 ? items[0].to : settingsPath(network.id)} replace />
    return <SettingsList network={network} groups={groups} />
  }
  const blocks = point ? pointBlocks(network, kind, point) : SECTIONS[section](network).filter(Boolean)
  return (
    <div className="@container flex w-full flex-col gap-6">
      <SettingsHeader network={network} title={title} parent={point && current.key === 'points' ? { to: pointsPath(network.id), label: current.label } : null} />
      <div key={key} className="flex flex-col gap-6 [&>*+*]:border-t [&>*+*]:border-gs-a400 [&>*+*]:pt-6">
        {blocks.map((b) => (
          <Block key={b.title} title={b.title} text={b.text}>
            {b.content}
          </Block>
        ))}
      </div>
    </div>
  )
}

const ROW = 'flex min-h-14 w-full items-center gap-3 py-2 text-left text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'

/** Телефон і планшет: список розділів групами, як у лівій панелі ПК; під назвою — що всередині. */
function SettingsList({ network, groups }) {
  const unread = useJournalUnread(canSeeJournal(network))
  return (
    <div className="flex w-full flex-col gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight">Налаштування мережі</h1>
        <p className="text-sm text-muted-foreground">{network.name}</p>
      </div>
      <div className="grid gap-x-10 gap-y-6 md:grid-cols-2">
        {groups.map((group) => (
          <nav key={group.title} aria-label={group.title} className="flex flex-col gap-1">
            <h2 className="text-xs font-medium text-gs-900">{group.title}</h2>
            <ul className="flex flex-col divide-y divide-gs-a400 border-y border-gs-a400">
              {group.items.map((item) => (
                <li key={item.key}>
                  <Link to={item.to} className={ROW}>
                    <item.icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate font-medium">{item.label}</span>
                      <span className="truncate text-xs text-muted-foreground">{item.hint}</span>
                    </span>
                    <CountBadge count={item.badge === 'journal' ? unread : (item.warn ?? 0)} />
                    <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
    </div>
  )
}

/**
 * Блок сторінки: широко — ліворуч назва 16/600 й пояснення, праворуч вміст; вузько — одне під одним. Кнопки вкладки (DialogFooter) —
 * у панелі внизу екрана, лише коли є що зберігати («Скасувати» — поля як були).
 */
function Block({ title, text, children }) {
  const [slot, setSlot] = useState(null)
  const [round, setRound] = useState(0)
  return (
    <section aria-label={title} className="grid gap-x-10 gap-y-3 @min-[56rem]:grid-cols-[minmax(14rem,1fr)_minmax(0,3fr)]">
      <div className="flex flex-col gap-1">
        <h2 className="text-base font-semibold">{title}</h2>
        {text && <p className="max-w-prose text-sm text-muted-foreground">{text}</p>}
      </div>
      {/* останній список блока — без лінії знизу: блоки вже розділяє сторінка */}
      <div className="@container flex min-w-0 flex-col gap-3 [&>*>:is([data-list-box],[data-block]):last-child]:shadow-none! [&>:is([data-list-box],[data-block]):has(+[role=region])]:shadow-none!">
        <DialogSlots footer={slot}>
          <Fragment key={round}>{children}</Fragment>
        </DialogSlots>
        <div
          role="region"
          aria-label="Незбережені зміни"
          data-keep-frame=""
          className="surface sticky bottom-3 z-10 hidden items-center gap-3 rounded-md p-2 pl-3 max-lg:bottom-[calc(5.5rem+env(safe-area-inset-bottom))] has-[[data-slot=dialog-footer]_button:enabled]:flex"
        >
          <span className="mr-auto min-w-0 truncate text-sm font-medium max-sm:hidden">Є незбережені зміни</span>
          <Button type="button" variant="quiet" className="max-sm:flex-1" onClick={() => setRound((n) => n + 1)}>
            Скасувати
          </Button>
          <div ref={setSlot} className="max-sm:flex-1 [&>*]:p-0" />
        </div>
      </div>
    </section>
  )
}

/** Магазин чи склад: усе на одній сторінці. */
function pointBlocks(network, kind, item) {
  const isStore = kind === 'stores'
  const other = isStore ? 'warehouses' : 'stores'
  const config = isStore ? STORE : WAREHOUSE
  const solo = soloOf(network)
  const canEdit = can(network, item.id, 'editLocation')
  return [
    {
      title: 'Назва й адреса',
      text: isStore ? 'Так магазин бачать працівники в меню, чеках і документах.' : 'Так склад бачать працівники в меню й документах.',
      content: <LocationGeneralTab key={`${item.name}:${item.address}`} config={config} network={network} item={item} onClose={saved} readOnly={!canEdit} />,
    },
    isStore && !solo && { title: 'Сьогодні працюють', text: 'Хто відкрив зміну чи вибрав цей магазин робочим місцем.', content: <PointWorkers network={network} store={item} /> },
    isStore &&
      !solo && {
        title: 'Комп’ютери магазину',
        text: 'З прив’язаного комп’ютера продають лише тут. А телефони продавців за ним бачать, чи вони в мережі магазину.',
        content: <PointComputers network={network} store={item} />,
      },
    // каси окремого магазину — на сторінці «Каси й термінали»
    isStore &&
      !solo &&
      canNetwork(network, 'cash') && {
        title: 'Каси й термінали',
        text: 'Каси цього магазину з податкової й банківські термінали до них.',
        content: prroOf(network) ? (
          <StoreCashCard network={network} store={item} canManage terminals />
        ) : (
          <p className="text-sm text-muted-foreground">Каси ще не отримано з ДПС — «Каси й термінали» в налаштуваннях мережі.</p>
        ),
      },
    // зв’язувати нема з чим і створити не можна — блоку немає
    canEdit &&
      !solo &&
      (network[other].length > 0 || canCreateIn(network, other)) && {
        title: isStore ? 'Склади, що постачають' : 'Магазини, які постачає',
        text: isStore ? 'Звідки товар переміщують у цей магазин.' : 'Куди звідси переміщують товар.',
        content: <LinkedLocationsTab network={network} kind={kind} item={item} />,
      },
    !solo && canNetwork(network, 'members') && { title: 'Працівники', text: isStore ? 'У кого є правила в цьому магазині.' : 'У кого є правила на цьому складі.', content: <PlacePeopleTab network={network} item={item} /> },
    !solo &&
      can(network, item.id, 'deleteLocation') && {
        title: config.deleteLabel,
        text: 'Можна перенести в архів — залишки, чеки й документи лишаться, точку можна відновити.',
        content: <DeletePoint network={network} kind={kind} item={item} config={config} />,
      },
  ].filter(Boolean)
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
