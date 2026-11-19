import { useEffect } from 'react'
import { NavLink } from 'react-router-dom'

import { Archive, Building2, ChevronRight, History, House, LayoutGrid, Lock, Monitor, Store, UserRound, Users, Warehouse } from '@/components/icons'
import { ProfileMenu } from '@/components/app/profile-menu'
import { useAuth } from '@/hooks/use-auth'
import { canSeeCustomers } from '@/lib/customers'
import { placeTitle, useCurrentPlace } from '@/lib/current-place'
import { canSeeJournal } from '@/lib/journal'
import { lockDevice, useLock } from '@/lib/lock'
import { canOpenNetworkSettings, canOpenPlaceSettings } from '@/lib/place-settings-context'
import { accountPath, archivePath, customersPath, devicePath, journalPath, locationPath, locationSettingsPath, networkPath, networkSettingsPath, networksPath } from '@/lib/routes'
import { isStaff } from '@/lib/staff'
import { cn } from '@/lib/utils'

/*
 * «Ще» (телефон, остання нижня вкладка; дизайн 2026-11-19): профіль → плитки решти розділів (Головна, Огляд, Покупці,
 * Журнал, Архів) → «Налаштування» ОКРЕМИМИ пунктами, кожен — свій екран: магазин (лише він), мережа (спільне), мій акаунт,
 * цей пристрій → «Заблокувати» (спільний пристрій).
 */
export function MorePage() {
  const { place, networks } = useCurrentPlace()
  const { currentUser } = useAuth()
  const staff = isStaff(currentUser)
  const { enabled: canLock } = useLock()

  useEffect(() => {
    document.title = 'Ще — EBox'
  }, [])

  const network = place?.network
  const tiles = [
    { to: networksPath(), label: 'Головна', icon: House, end: true },
    place && { to: place.kind === 'network' ? networkPath(network.id) : locationPath(network.id, place.kind, place.item.id), label: 'Огляд', icon: LayoutGrid, end: true },
    network && canSeeCustomers(network) && { to: customersPath(network.id), label: 'Покупці', icon: Users },
    networks.some(canSeeJournal) && { to: journalPath(), label: 'Журнал', icon: History },
    !staff && { to: archivePath(), label: 'Архів', icon: Archive },
  ].filter(Boolean)

  const isPoint = place && place.kind !== 'network'
  const entries = [
    isPoint && canOpenPlaceSettings(network, place.kind, place.item.id) && {
      to: locationSettingsPath(network.id, place.kind, place.item.id),
      icon: place.kind === 'stores' ? Store : Warehouse,
      title: `${place.kind === 'stores' ? 'Магазин' : 'Склад'} «${placeTitle(place)}»`,
      sub: place.solo ? 'Каси, команда, валюти, знижки, бонуси, друк' : 'Каси й термінали, склади, хто тут працює',
      accent: true,
    },
    network && !place.solo && canOpenNetworkSettings(network) && {
      to: networkSettingsPath(network.id),
      icon: Building2,
      title: `Мережа «${network.name}»`,
      sub: 'Команда, валюти, знижки, бонуси, друк',
      accent: place.kind === 'network',
    },
    { to: accountPath(), icon: UserRound, title: 'Мій акаунт', sub: 'Профіль, безпека, ключ КЕП' },
    { to: devicePath(), icon: Monitor, title: 'Цей пристрій', sub: 'Вигляд, звук, принтери' },
  ].filter(Boolean)

  return (
    <div className="flex w-full max-w-xl flex-col gap-6">
      <h1 className="sr-only">Ще</h1>
      <div className="flex rounded-card bg-surface p-1">
        <ProfileMenu />
      </div>

      <div className="grid grid-cols-3 gap-2">
        {tiles.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className="flex h-20 flex-col items-center justify-center gap-1.5 rounded-card bg-surface text-sm font-semibold outline-none hover:bg-raised/60 focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-6 [&_svg]:text-muted-foreground">
            <t.icon aria-hidden="true" />
            {t.label}
          </NavLink>
        ))}
      </div>

      <section aria-label="Налаштування" className="flex flex-col gap-2">
        <h2 className="px-1 text-sm font-semibold text-muted-foreground">Налаштування</h2>
        <div className="flex flex-col divide-y overflow-hidden rounded-card bg-surface">
          {entries.map((e) => (
            <NavLink key={e.to} to={e.to} className="flex min-h-17 items-center gap-3 px-4 py-2.5 outline-none hover:bg-raised/60 focus-visible:bg-raised/60">
              <span aria-hidden="true" className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg [&_svg]:size-5.5', e.accent ? 'bg-action text-white' : 'bg-raised text-muted-foreground')}>
                <e.icon />
              </span>
              <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                <span className="truncate text-nav font-semibold">{e.title}</span>
                <span className="text-xs text-muted-foreground">{e.sub}</span>
              </span>
              <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" />
            </NavLink>
          ))}
        </div>
      </section>

      {canLock && (
        <button type="button" onClick={lockDevice} className="flex h-12 items-center justify-center gap-2 rounded-card bg-surface text-nav font-medium">
          <Lock className="size-5" aria-hidden="true" />
          Заблокувати
        </button>
      )}
    </div>
  )
}
