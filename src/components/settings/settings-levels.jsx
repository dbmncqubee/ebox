import { useNavigate } from 'react-router-dom'
import {
  BadgePercent,
  CircleDollarSign,
  Coins,
  FileKey,
  Gift,
  Info,
  Link2,
  LogOut,
  MonitorCog,
  Palette,
  Printer,
  Receipt,
  Settings2,
  ShieldCheck,
  Store,
  UserRound,
  Users,
  Volume2,
  Warehouse,
} from '@/components/icons'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { AboutTab } from '@/components/account/about-tab'
import { AppearanceTab } from '@/components/account/appearance-tab'
import { KepTab } from '@/components/account/kep-tab'
import { PrintersTab } from '@/components/account/printers-tab'
import { ProfileTab } from '@/components/account/profile-tab'
import { SecurityTab } from '@/components/account/security-tab'
import { SoundTab } from '@/components/account/sound-tab'
import { isDesktop, SystemTab } from '@/components/account/system-tab'
import { NetworkCashTab, StoreCashCard } from '@/components/networks/cash-registers'
import { LinkedLocationsTab } from '@/components/networks/linked-locations-tab'
import { LocationGeneralTab, STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { NetworkBonusTab } from '@/components/networks/network-bonus-tab'
import { NetworkCurrenciesSection } from '@/components/networks/network-currencies-tab'
import { NetworkDiscountsTab } from '@/components/networks/network-groups-tab'
import { NetworkMembersTab } from '@/components/networks/network-members-tab'
import { NetworkPrintTab } from '@/components/networks/network-print-tab'
import { NetworkRoundingTab } from '@/components/networks/network-rounding-tab'
import { PlacePeopleTab } from '@/components/networks/place-people-tab'
import { NetworkNameTab } from '@/components/settings/network-name-tab'
import { logout } from '@/lib/auth'
import { locationSettingsPath } from '@/lib/routes'
import { archiveLocation, can, canEditLocationIn, canNetwork, deleteLocation, deleteNetwork } from '@/lib/networks'
import { canChoosePrinter } from '@/lib/printers'
import { prroOf, storeCashState } from '@/lib/prro'
import { isStaff } from '@/lib/staff'
import { formatShortName } from '@/lib/user-name'

/*
 * Налаштування — ОДНЕ місце, рівнями (DESIGN.md, «Налаштування»). Колір рівня показує, на що діє налаштування:
 *   point — ця точка (зелений): назва й адреса, пов’язані точки, каси й термінали, хто тут працює;
 *           окремий магазин (без мережі) — увесь його бізнес тут же (команда, каси, валюти, знижки…);
 *   net   — уся мережа (жовтий): назва, команда, каси ФОП, валюти, заокруглення, знижки, бонуси, друк;
 *   pts   — точки мережі (коли «де я» — сама мережа): перехід у налаштування точки;
 *   me    — ваш акаунт (синій): профіль, безпека, ключ КЕП;
 *   dev   — цей пристрій (фіолетовий): вигляд, звук, принтери, система, про програму.
 * Кожен пункт: { id, label, icon, keywords, badge?, content } або перехід { id, label, icon, to }.
 * id — унікальні на всіх рівнях (адреса /settings/<id>).
 */

export const LEVEL_TONE = { point: 'bg-primary', net: 'bg-amber-500', pts: 'bg-muted-foreground', me: 'bg-sky-500', dev: 'bg-violet-500' }

const pointsWord = (n) => (n === 1 ? 'точки' : `${n} ${n >= 2 && n <= 4 ? 'точки' : 'точок'}`)

/** Що написати над налаштуванням: на що воно діє. */
export function scopeOf(levelKey, place) {
  const net = place?.network
  if (levelKey === 'point') return place.solo ? `Діє для ${place.kind === 'stores' ? 'магазину' : 'складу'} «${place.item.name}»` : `Діє лише для точки «${place.item.name}»`
  if (levelKey === 'net') {
    const names = [...net.stores, ...net.warehouses].map((x) => x.name)
    return names.length <= 4 ? `Діє для всіх точок мережі: ${names.join(', ')}` : `Діє для всіх ${names.length} точок мережі «${net.name}»`
  }
  if (levelKey === 'me') return 'Лише ваш акаунт — на всіх пристроях'
  if (levelKey === 'dev') return 'Лише на цьому пристрої'
  return ''
}

/** Пункти мережі за правилами (немає правила — немає пункту). solo — окремий магазин: каси разом із терміналами. */
function networkItems(network, solo) {
  const memberCount = 1 + (network.memberIds?.length ?? 0)
  const noCashStores = network.stores.filter((s) => storeCashState(network, s.id) === 'none').length
  return {
    members: canNetwork(network, 'members') && {
      id: 'members',
      label: 'Команда',
      icon: Users,
      badge: memberCount,
      keywords: ['учасники', 'працівник', 'додати', 'посилання', 'робочий час', 'звільнити', 'права', 'доступ', 'продавець', 'касир'],
      content: <NetworkMembersTab network={network} />,
    },
    cash: canNetwork(network, 'cash') && {
      id: 'cash',
      label: solo ? 'Каси й термінали' : 'ФОП і каси',
      icon: Receipt,
      alert: noCashStores,
      keywords: ['ПРРО', 'ДПС', 'фіскальний', 'господарська одиниця', 'автозакриття', 'зміна', 'тестовий', 'бойовий', 'ФОП', ...(solo ? ['термінал', 'еквайринг', 'ПриватБанк'] : [])],
      content: <NetworkCashTab network={network} />,
    },
    currencies: canNetwork(network, 'currencies') && {
      id: 'currencies',
      label: 'Валюти',
      icon: Coins,
      keywords: ['курс', 'НБУ', 'долар', 'євро', 'криптовалюти', 'гривня'],
      content: <NetworkCurrenciesSection network={network} />,
    },
    rounding: canNetwork(network, 'currencies') && {
      id: 'rounding',
      label: 'Заокруглення',
      icon: CircleDollarSign,
      keywords: ['копійки', '10 коп', 'кругла ціна', 'готівка'],
      content: <NetworkRoundingTab network={network} />,
    },
    groups: canNetwork(network, 'productGroups') && {
      id: 'groups',
      label: 'Знижки',
      icon: BadgePercent,
      keywords: ['знижка', 'максимальна знижка', 'ціна закупівлі', 'каса'],
      content: <NetworkDiscountsTab network={network} />,
    },
    bonuses: canNetwork(network, 'bonuses') && {
      id: 'bonuses',
      label: 'Бонуси',
      icon: Gift,
      keywords: ['бонусна програма', 'кешбек', 'відсоток', 'нарахування', 'лояльність'],
      content: <NetworkBonusTab key={JSON.stringify(network.bonusProgram ?? null)} network={network} />,
    },
    print: canNetwork(network, 'print') && {
      id: 'print',
      label: 'Друк',
      icon: Printer,
      keywords: ['етикетка', 'шаблон', 'конструктор', 'штрихкод', 'цінник', 'шрифт', 'чек'],
      content: <NetworkPrintTab network={network} />,
    },
  }
}

/** Рівні налаштувань для місця («де я») і людини. place може бути null (ще немає жодного місця). */
export function settingsLevels(place, user) {
  const levels = []
  if (place) {
    const { network, kind, item, solo } = place
    const net = networkItems(network, solo)
    if (kind === 'network') {
      const points = ['stores', 'warehouses'].flatMap((k) =>
        network[k]
          .filter((x) => canEditLocationIn(network, k, x.id))
          .map((x) => ({ id: `point-${x.id}`, label: x.name, icon: k === 'stores' ? Store : Warehouse, to: locationSettingsPath(network.id, k, x.id) }))
      )
      if (points.length) levels.push({ key: 'pts', title: 'Точки мережі', sub: '', items: points })
    } else {
      const isStore = kind === 'stores'
      const config = isStore ? STORE : WAREHOUSE
      const canEdit = can(network, item.id, 'editLocation')
      const own = [
        {
          id: 'general',
          label: 'Загальні',
          icon: Settings2,
          keywords: ['назва', 'адреса', 'мережа', 'видалити', 'архів'],
          content: <PointGeneral key={JSON.stringify(item)} network={network} kind={kind} item={item} config={config} solo={solo} readOnly={!canEdit} />,
        },
        canEdit && {
          id: 'links',
          label: isStore ? 'Склади' : 'Магазини',
          icon: Link2,
          keywords: ['зв’язок', 'постачання', 'переміщення', isStore ? 'склад' : 'магазин', 'підключити'],
          content: <LinkedLocationsTab key={item.id} network={network} kind={kind} item={item} />,
        },
      ]
      if (solo) {
        // окремий магазин: усе його в одному рівні, без слова «мережа»
        own.push(net.members, ...(isStore ? [net.cash, net.currencies, net.rounding, net.groups, net.bonuses, net.print] : [net.currencies, net.print]))
      } else {
        if (isStore && canNetwork(network, 'cash')) {
          own.push({
            id: 'terminals',
            label: 'Каси й термінали',
            icon: Receipt,
            keywords: ['ПРРО', 'ДПС', 'господарська одиниця', 'фіскальний', 'термінал', 'еквайринг', 'ПриватБанк', 'картка'],
            content: prroOf(network) ? (
              <StoreCashCard network={network} store={item} canManage={canNetwork(network, 'cash')} terminals />
            ) : (
              <p className="text-sm text-muted-foreground">Каси ще не отримано з ДПС — їх отримують у «ФОП і каси» мережі.</p>
            ),
          })
        }
        if (canNetwork(network, 'members')) {
          own.push({ id: 'people', label: 'Хто тут працює', icon: Users, keywords: ['учасники', 'працівники', 'права', 'доступ', 'команда'], content: <PlacePeopleTab network={network} item={item} /> })
        }
      }
      levels.push({
        key: 'point',
        title: solo ? item.name : `${isStore ? 'Магазин' : 'Склад'} «${item.name}»`,
        sub: solo ? (isStore ? 'ваш магазин' : 'ваш склад') : 'лише ця точка',
        items: own.filter(Boolean),
      })
    }
    if (!solo) {
      const shared = [
        network.access?.isOwner && {
          id: 'network',
          label: 'Загальні',
          icon: Settings2,
          keywords: ['назва мережі', 'перейменувати', 'видалити мережу'],
          content: <NetworkGeneral key={network.name} network={network} />,
        },
        net.members,
        net.cash,
        net.currencies,
        net.rounding,
        net.groups,
        net.bonuses,
        net.print,
      ].filter(Boolean)
      if (shared.length) {
        const total = network.stores.length + network.warehouses.length
        levels.push({ key: 'net', title: `Мережа «${network.name}»`, sub: `усі ${pointsWord(total)}`, items: shared })
      }
    }
  }
  if (user) {
    levels.push({
      key: 'me',
      title: 'Ви',
      sub: 'ваш акаунт',
      items: [
        { id: 'profile', label: 'Профіль', icon: UserRound, keywords: ['ім’я', 'прізвище', 'пошта', 'вийти'], content: <AccountProfile key={`${user.id}:${user.firstName}:${user.lastName}:${user.email}`} user={user} /> },
        { id: 'security', label: 'Безпека', icon: ShieldCheck, keywords: ['пароль', 'пристрої', 'вихід', 'сесії'], content: <SecurityTab user={user} /> },
        !isStaff(user) && { id: 'kep', label: 'Ключ КЕП', icon: FileKey, keywords: ['підпис', 'ключ', 'сертифікат', 'РНОКПП', 'ДПС'], content: <KepTab user={user} /> },
      ].filter(Boolean),
    })
  }
  levels.push({
    key: 'dev',
    title: 'Цей пристрій',
    sub: 'лише тут',
    items: [
      { id: 'appearance', label: 'Вигляд', icon: Palette, keywords: ['тема', 'темна', 'світла', 'системна', 'оформлення'], content: <AppearanceTab /> },
      { id: 'sound', label: 'Звук', icon: Volume2, keywords: ['сканер', 'сигнал', 'штрихкод', 'гучність'], content: <SoundTab /> },
      canChoosePrinter() && { id: 'printers', label: 'Принтери', icon: Printer, keywords: ['принтер', 'друк', 'етикетка', 'чек', 'стрічка'], content: <PrintersTab /> },
      isDesktop() && { id: 'system', label: 'Система', icon: MonitorCog, keywords: ['windows', 'автозапуск', 'трей', 'хрестик', 'закрити'], content: <SystemTab /> },
      isDesktop() && { id: 'about', label: 'Про програму', icon: Info, keywords: ['версія', 'оновлення', 'оновити', 'перевірити'], content: <AboutTab /> },
    ].filter(Boolean),
  })
  return levels
}

/** Знайти пункт за id: { level, item } або null. */
export function findSetting(levels, id) {
  for (const level of levels) {
    const item = level.items.find((i) => i.id === id)
    if (item) return { level, item }
  }
  return null
}

/* ---------- сторінки з діями видалення / виходу ---------- */

/** «Загальні» точки: назва, адреса, мережа → унизу «Видалити магазин» / «В архів» (за правилами). */
function PointGeneral({ network, kind, item, config, solo, readOnly }) {
  const navigate = useNavigate()
  const own = kind === 'stores' ? 'Магазин' : 'Склад'
  const ownerSolo = solo && network.access?.isOwner
  const canDelete = ownerSolo || can(network, item.id, 'deleteLocation')
  return (
    <div className="flex flex-col gap-8">
      <LocationGeneralTab config={config} network={network} item={item} onClose={() => {}} readOnly={readOnly} />
      {canDelete && (
        <ConfirmDeleteButton
          className="self-start"
          label={config.deleteLabel}
          title={config.deleteTitle(item)}
          description={ownerSolo ? `${own} буде видалено разом із товарами, залишками, учасниками й налаштуваннями. Цю дію не можна скасувати.` : config.deleteHint}
          confirmText={item.name}
          errorMessage={config.deleteError}
          onDelete={() => (ownerSolo ? deleteNetwork(network.id) : deleteLocation(network.id, kind, item.id))}
          onArchive={() => archiveLocation(network.id, kind, item.id)}
          archiveHint={config.archiveHint}
          onDeleted={() => navigate('/', { replace: true })}
        />
      )}
    </div>
  )
}

/** «Загальні» мережі: назва → унизу «Видалити мережу» (лише власник). */
function NetworkGeneral({ network }) {
  const navigate = useNavigate()
  const parts = []
  if (network.stores.length) parts.push(`магазини (${network.stores.length})`)
  if (network.warehouses.length) parts.push(`склади (${network.warehouses.length})`)
  if (network.memberIds?.length) parts.push('учасники')
  const withContents = parts.length ? `Разом із мережею буде видалено ${parts.join(', ')}. ` : ''
  return (
    <div className="flex flex-col gap-8">
      <NetworkNameTab network={network} />
      <ConfirmDeleteButton
        className="self-start"
        label="Видалити мережу"
        title={`Видалити мережу «${network.name}»?`}
        description={`${withContents}Цю дію не можна скасувати.`}
        confirmText={network.name}
        errorMessage="Не вдалося видалити мережу. Спробуйте ще раз."
        onDelete={() => deleteNetwork(network.id)}
        onDeleted={() => navigate('/', { replace: true })}
      />
    </div>
  )
}

/** «Профіль»: ім’я й пошта → унизу «Вийти з акаунта» (з підтвердженням). */
function AccountProfile({ user }) {
  const navigate = useNavigate()
  return (
    <div className="flex flex-col gap-8">
      <ProfileTab user={user} onClose={() => {}} />
      <ConfirmDeleteButton
        className="self-start"
        icon={LogOut}
        label="Вийти з акаунта"
        title={`Вийти з акаунта «${formatShortName(user)}»?`}
        description="Ви вийдете з цього профілю на цьому пристрої. Інші профілі на пристрої залишаться."
        confirmLabel="Вийти"
        busyLabel="Виходимо…"
        errorMessage="Не вдалося вийти. Спробуйте ще раз."
        onDelete={async () => {
          const next = await logout()
          navigate(next ? '/' : '/login', { replace: true })
        }}
      />
    </div>
  )
}
