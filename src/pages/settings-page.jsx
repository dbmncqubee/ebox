import { Fragment, useEffect } from 'react'
import { Navigate, NavLink, useParams } from 'react-router-dom'

import { Building2, ChevronLeft, ChevronRight, Settings, Warehouse } from '@/components/icons'
import { initialsOf } from '@/components/app/app-nav'
import { NotFound } from '@/components/not-found'
import { NAV_ITEM, NAV_ITEM_ACTIVE, NAV_ITEM_IDLE } from '@/components/nav-item'
import { settingsLevels } from '@/components/settings/settings-levels'
import { useSidebar } from '@/components/ui/sidebar'
import { useAuth } from '@/hooks/use-auth'
import { useNetworks } from '@/hooks/use-networks'
import { resolvePlace } from '@/lib/current-place'
import { canOpenNetworkSettings, canOpenPlaceSettings } from '@/lib/place-settings-context'
import { appSettingsPath, locationSettingsPath, networkSettingsPath } from '@/lib/routes'
import { formatShortName } from '@/lib/user-name'
import { cn } from '@/lib/utils'

/*
 * Налаштування — У КОЖНОГО ОБʼЄКТА СВОЇ (рішення власника 2026-11-19: одне спільне місце — «ужасная идея»):
 *   scope 'point'   — магазин / склад: лише ця точка (окремий магазин без мережі — увесь його бізнес тут);
 *   scope 'network' — мережа: спільне для всіх її точок (+ перехід у налаштування кожної точки);
 *   scope 'app'     — «Налаштування» програми (кнопка внизу лівої панелі): обліковий запис (профіль, безпека, ключ КЕП) і цей
 *                     пристрій (вигляд, звук, принтери, система, про програму) — разом, двома групами, як було (рішення власника 2026-11-19).
 * Відкриваються від самого обʼєкта: шестерня в картці «де я» й у списку місць, шестерня біля назви мережі, «Налаштування» внизу панелі.
 * Будова: угорі — чиє це (квадрат, «Налаштування магазину «…»», підпис) → ліворуч пункти (вибраний — залитий акцентом),
 * праворуч вміст пункту з його кнопками. Телефон: спершу список пунктів, натиснули — вміст із «‹ Назад».
 */
export function SettingsPage({ scope, kind }) {
  const { networkId, itemId, tab } = useParams()
  const networks = useNetworks()
  const { currentUser } = useAuth()
  const { isMobile } = useSidebar()

  let place = null
  if (scope === 'point') place = resolvePlace(networks, { n: networkId, k: kind, i: itemId })
  if (scope === 'network') place = resolvePlace(networks, { n: networkId })

  const view = describe(scope, place, currentUser)
  useEffect(() => {
    if (view) document.title = `${view.title} — EBox`
  }, [view?.title])

  // мережа з однієї точки — це просто магазин: її налаштування — налаштування точки
  if (scope === 'network' && place && place.kind !== 'network') return <Navigate to={locationSettingsPath(place.network.id, place.kind, place.item.id, tab)} replace />
  if (!view) return <NotFound title="Налаштування не знайдено" />

  const items = view.items
  const current = items.find((i) => i.id === tab && !i.to)
  // компʼютер і планшет: без пункту — одразу перший; телефон — список пунктів
  if (!current && !isMobile) {
    const first = items.find((i) => !i.to)
    if (first) return <Navigate to={view.path(first.id)} replace />
  }

  return (
    <div className="flex w-full max-w-6xl flex-col gap-6">
      <header className="flex items-center gap-4">
        {isMobile && current ? (
          <NavLink to={view.path()} className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-control" aria-label="Назад до списку">
            <ChevronLeft aria-hidden="true" />
          </NavLink>
        ) : (
          <span aria-hidden="true" className="flex size-14 shrink-0 items-center justify-center rounded-card bg-action text-lg font-bold text-white [&_svg]:size-7">
            {view.mark}
          </span>
        )}
        <div className="flex min-w-0 flex-col gap-0.5">
          <h1 className="text-xl leading-tight font-bold break-words sm:text-2xl">{isMobile && current ? current.label : view.title}</h1>
          <span className="text-sm text-muted-foreground">{isMobile && current ? view.title : view.sub}</span>
        </div>
      </header>

      <div className="flex min-w-0 gap-8">
        {(!isMobile || !current) && (
          <nav aria-label="Пункти налаштувань" className={cn('flex shrink-0 flex-col gap-1', isMobile ? 'w-full' : 'w-64')}>
            {items.map((item, index) =>
              item.to ? (
                <Fragment key={item.id}>
                {index === items.findIndex((i) => i.to) && <div className="px-3 pt-4 pb-1 text-xs font-semibold text-muted-foreground">Магазини й склади</div>}
                <NavLink to={item.to} className={cn(NAV_ITEM, NAV_ITEM_IDLE, 'h-12')}>
                  <item.icon aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <ChevronRight className="text-muted-foreground" aria-hidden="true" />
                </NavLink>
                </Fragment>
              ) : (
                <Fragment key={item.id}>
                {item.group && item.group !== items[index - 1]?.group && <div className={cn('px-3 pb-1 text-xs font-semibold text-muted-foreground', index > 0 && 'pt-4')}>{item.group}</div>}
                <NavLink to={view.path(item.id)} aria-current={item.id === tab ? 'page' : undefined} className={cn(NAV_ITEM, item.id === tab ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE, 'h-12')}>
                  <item.icon aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  {item.alert > 0 && <span className="size-2 rounded-full bg-destructive" aria-label="Потребує уваги" />}
                  {isMobile && <ChevronRight className="text-muted-foreground" aria-hidden="true" />}
                </NavLink>
                </Fragment>
              )
            )}
            {view.link && (
              <NavLink to={view.link.to} className="mt-4 flex items-center gap-3 rounded-card bg-surface p-3 outline-none hover:bg-raised/60 focus-visible:ring-2 focus-visible:ring-ring">
                <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-raised text-muted-foreground [&_svg]:size-5.5">
                  <view.link.icon />
                </span>
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="text-nav font-semibold">{view.link.title}</span>
                  <span className="text-xs text-muted-foreground">{view.link.sub}</span>
                </span>
                <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
              </NavLink>
            )}
          </nav>
        )}
        {current && <SettingsContent key={`${view.key}:${current.id}`} item={current} showTitle={!isMobile} />}
      </div>
    </div>
  )
}

/** Вміст пункту: назва (на компʼютері) → вміст із його кнопками на своєму місці (під полями, а не в окремій панелі). */
function SettingsContent({ item, showTitle }) {
  return (
    <section
      aria-label={item.label}
      className="flex min-w-0 max-w-3xl flex-1 flex-col gap-4 [&_[data-slot=dialog-footer]]:justify-start [&_[data-slot=dialog-footer]]:bg-transparent [&_[data-slot=dialog-footer]]:p-0"
    >
      {showTitle && <h2 className="text-xl font-semibold">{item.label}</h2>}
      {item.content}
    </section>
  )
}

/** Що показати для обʼєкта: назва, підпис, квадрат, пункти, адреса пункту, перехід (точка → мережа). */
function describe(scope, place, user) {
  const levels = settingsLevels(place, user)
  const level = (key) => levels.find((l) => l.key === key)
  if (scope === 'point') {
    if (!place || place.kind === 'network' || !canOpenPlaceSettings(place.network, place.kind, place.item.id)) return null
    const { network, kind, item, solo } = place
    const isStore = kind === 'stores'
    const what = isStore ? 'магазину' : 'складу'
    const own = level('point')
    if (!own) return null
    const total = network.stores.length + network.warehouses.length
    return {
      key: `point:${item.id}`,
      title: `Налаштування ${what} «${item.name}»`,
      sub: solo ? (isStore ? 'Ваш магазин' : 'Ваш склад') : `Лише ця точка · мережа «${network.name}»`,
      mark: isStore ? initialsOf(item.name) : <Warehouse />,
      items: own.items,
      path: (tab) => locationSettingsPath(network.id, kind, item.id, tab),
      link:
        !solo && canOpenNetworkSettings(network)
          ? { to: networkSettingsPath(network.id), icon: Building2, title: `Мережа «${network.name}»`, sub: `Команда, каси ФОП, валюти, знижки, бонуси, друк — спільне для всіх ${total} точок` }
          : null,
    }
  }
  if (scope === 'network') {
    if (!place || place.kind !== 'network' || !canOpenNetworkSettings(place.network)) return null
    const { network } = place
    const shared = level('net')
    if (!shared) return null
    const points = level('pts')?.items ?? []
    const total = network.stores.length + network.warehouses.length
    return {
      key: `network:${network.id}`,
      title: `Налаштування мережі «${network.name}»`,
      sub: `Спільне для всіх ${total} точок`,
      mark: <Building2 />,
      items: [...shared.items, ...points],
      path: (tab) => networkSettingsPath(network.id, tab),
      link: null,
    }
  }
  if (scope === 'app') {
    // «Налаштування» програми (кнопка внизу лівої панелі, як і раніше): обліковий запис і цей пристрій — разом, двома групами
    const me = level('me')?.items ?? []
    const dev = level('dev')?.items ?? []
    return {
      key: 'app',
      title: 'Налаштування',
      sub: user ? `${formatShortName(user)} · ${user.email}` : '',
      mark: <Settings />,
      items: [...me.map((i) => ({ ...i, group: 'Обліковий запис' })), ...dev.map((i) => ({ ...i, group: 'Цей пристрій' }))],
      path: appSettingsPath,
      link: null,
    }
  }
  return null
}
