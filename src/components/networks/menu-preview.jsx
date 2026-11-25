import { Building2, Lock, SlidersHorizontal, Store, Warehouse } from 'lucide-react'

import { NAV_ITEM, NAV_ITEM_IDLE } from '@/components/nav-item'
import { Button } from '@/components/ui/button'
import { menuOf } from '@/lib/menu'
import { placeName, soloOf } from '@/lib/networks'
import { settingsMenuOf } from '@/lib/settings-menu'
import { sellStores } from '@/lib/workplace'
import { cn } from '@/lib/utils'

/** Мережа очима людини з такими правилами (як lib/networks viewFor) — для меню й підписів. */
export function networkAs(network, rules) {
  const visible = (item) => Boolean(rules.locations[item.id])
  return {
    ...network,
    locationCount: network.locationCount ?? network.stores.length + network.warehouses.length,
    stores: network.stores.filter(visible),
    warehouses: network.warehouses.filter(visible),
    access: { isOwner: false, network: rules.network, locations: rules.locations },
  }
}

/** Розділи меню людини й налаштувань: ['Каса', 'Чеки', …, 'Працівники']. */
export const menuLabels = (network, rules) => {
  const seen = networkAs(network, rules)
  return [...menuOf(seen), ...settingsMenuOf(seen)].flatMap((g) => g.items).map((x) => x.label)
}

/** «Так бачить …» — ліва панель людини з такими правилами: плитка місця → «Каса» → розділи (lib/menu). Лише вигляд. */
export function MenuPreview({ network, rules }) {
  const seen = networkAs(network, rules)
  const groups = menuOf(seen)
  const primary = groups.flatMap((g) => g.items).find((x) => x.primary)
  const rest = groups.map((g) => ({ ...g, items: g.items.filter((x) => !x.primary) })).filter((g) => g.items.length)
  const settings = settingsMenuOf(seen).flatMap((g) => g.items)
  const solo = soloOf(seen)
  const stores = sellStores(seen)
  const Icon = !solo ? Building2 : solo.kind === 'warehouses' ? Warehouse : Store
  const sub = solo ? solo.item.address || (solo.kind === 'stores' ? 'Магазин' : 'Склад') : stores.length === 1 ? stores[0].name : stores.length > 1 ? 'Магазин вибирає щодня' : 'Мережа'
  return (
    <div aria-hidden="true" className="flex flex-col gap-3 overflow-hidden rounded-lg bg-background p-3 shadow-gs-border">
      <span className="flex min-h-14 items-center gap-3 rounded-md bg-gs-bg px-3 py-2 shadow-gs-border">
        <Icon className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-sm font-medium">{placeName(network)}</span>
          <span className="truncate text-xs text-muted-foreground">{sub}</span>
        </span>
        {stores.length === 1 && !solo && <Lock className="size-4 shrink-0 text-muted-foreground" />}
      </span>
      {primary && (
        <Button asChild className="w-full">
          <span>
            <primary.icon />
            {primary.label}
          </span>
        </Button>
      )}
      {rest.map((group, i) => (
        <div key={group.key} className={cn('flex flex-col', i > 0 && 'border-t border-gs-a400 pt-3')}>
          {group.items.map((item) => (
            <span key={item.key} className={cn(NAV_ITEM, NAV_ITEM_IDLE)}>
              <item.icon />
              <span className="min-w-0 flex-1 truncate">{item.label}</span>
            </span>
          ))}
        </div>
      ))}
      {settings.length > 0 && (
        <div className={cn('flex flex-col', rest.length > 0 && 'border-t border-gs-a400 pt-3')}>
          <span className={cn(NAV_ITEM, NAV_ITEM_IDLE)}>
            <SlidersHorizontal />
            <span className="min-w-0 flex-1 truncate">Налаштування мережі</span>
          </span>
          <span className="px-3 pl-9 text-xs text-muted-foreground">{settings.map((x) => x.label).join(', ')}</span>
        </div>
      )}
      {groups.length === 0 && settings.length === 0 && <p className="py-6 text-center text-sm text-muted-foreground">Доступу ще немає</p>}
    </div>
  )
}
