/**
 * Меню бізнесу (рішення власника 2026-11-25): розділи — у мережі, а не в кожній її точці. «Каса» — у робочому місці людини
 * (lib/workplace), «Чеки» й «Облік» — магазину, де людина зараз працює, «Товари» — з вибором точки.
 * Окремий магазин чи склад (мережа з однієї точки) — те саме меню без вибору точки.
 */
import { BarChart3, Building2, CalendarDays, ClipboardList, Package, Receipt, ShoppingCart, Users } from 'lucide-react'
import { matchPath } from 'react-router-dom'

import { canSeePartners } from '@/lib/customer-debts'
import { canSeeCustomers } from '@/lib/customers'
import { can, canAny, canCreateIn, canEditLocationIn, canNetwork, soloOf } from '@/lib/networks'
import {
  customersPath, locationProductsPath, locationStockPath, networkProductsPath, networkReceiptsPath, networkSalePath, networkStockPath, receiptsPath, reportsPath, salePath, schedulePath, suppliersPath,
} from '@/lib/routes'
import { RECEIPT_RULES, STOCK_RULES } from '@/lib/rules'
import { canSuppliers } from '@/lib/suppliers'
import { sellStores } from '@/lib/workplace'

const KINDS = ['stores', 'warehouses']

/** Точки мережі, де людина має хоч одне з правил: [{ key: 'stores:<id>', kind, item }]. */
export const placesWith = (network, rules, kinds = KINDS) =>
  network ? kinds.flatMap((kind) => network[kind].filter((x) => canAny(network, x.id, rules)).map((x) => ({ key: `${kind}:${x.id}`, kind, item: x }))) : []

/**
 * Точки, які «Чеки» й «Облік» показують без вибору магазину (власник 2026-12-16: «в чеках и учёте удали выбор магазина, только
 * тот, в котором мы сейчас находимся»): магазин, де людина зараз працює. Магазину ще не вибрано (чи прав у ньому немає) — усі, де
 * можна, як і раніше зі списком. Точку, де людина не продає (склад; магазин лише з правом обліку чи
 * чеків), робочим місцем не виберуть: власник відкриває «Облік» складу зі сторінки складу, решті такі точки лишаються у списку поруч зі своїм магазином.
 */
export function placesHere(network, rules, storeId, kinds = KINDS) {
  const places = placesWith(network, rules, kinds)
  const here = places.find((p) => p.kind === 'stores' && p.item.id === storeId)
  const owner = Boolean(network?.access?.isOwner)
  if (!here) return { here: null, places, owner }
  return { here, places: owner ? [here] : [here, ...places.filter((p) => p !== here && (p.kind === 'warehouses' || !can(network, p.item.id, 'sell')))], owner }
}

/** «Працівники» — власник і довірені (правило мережі «Працівники»). */
export const canSeePeople = (network) => Boolean(network && canNetwork(network, 'members'))

/** «Магазини й склади» бачить той, хто їх налаштовує, створює чи веде каси мережі. */
export const canSeePoints = (network) =>
  Boolean(
    network &&
      !soloOf(network) &&
      (network.access?.isOwner || canNetwork(network, 'cash') || KINDS.some((kind) => canCreateIn(network, kind) || network[kind].some((x) => canEditLocationIn(network, kind, x.id))))
  )

const at = (pattern) => (pathname) => Boolean(matchPath({ path: pattern, end: false }, pathname))

/**
 * Щоденна робота мережі чи окремої точки групами: [{ key, title?, items: [{ key, to, label, icon, match(pathname), badge: 'network' | null }] }]. Керування (точки, люди, каси, журнал, архів) — групами під нею (lib/settings-menu panelGroupsOf).
 * Одне для всіх (рішення власника 2026-11-25, варіант «А»): чого людині не дозволено — того в меню немає. «Каса» — звичайний пункт, як усі (власник 2026-12-09: «кнопку касса я хочу чтобы были как все остальные в боковой панели»).
 * saleStoreId — робоче місце людини (немає — сторінка вибору).
 */
export function menuOf(network, saleStoreId = null) {
  if (!network) return []
  const solo = soloOf(network)
  const id = network.id
  const item = solo?.item
  const own = (list) => list.filter(Boolean)
  const main = own([
    sellStores(network).length > 0 && {
      key: 'sale',
      to: solo ? salePath(id, item.id) : saleStoreId ? salePath(id, saleStoreId) : networkSalePath(id),
      label: 'Каса',
      icon: ShoppingCart,
      match: (p) => at('/networks/:networkId/stores/:itemId/sale')(p) || at('/networks/:networkId/sale')(p),
    },
    placesWith(network, RECEIPT_RULES, ['stores']).length > 0 && {
      key: 'receipts',
      to: solo ? receiptsPath(id, item.id) : networkReceiptsPath(id),
      label: 'Чеки',
      icon: Receipt,
      match: (p) => at('/networks/:networkId/receipts')(p) || at('/networks/:networkId/stores/:itemId/receipts')(p),
    },
    placesWith(network, ['productsView']).length > 0 && {
      key: 'products',
      to: solo ? locationProductsPath(id, solo.kind, item.id) : networkProductsPath(id),
      label: 'Товари',
      icon: Package,
      match: (p) => at('/networks/:networkId/products')(p) || at('/networks/:networkId/:kind/:itemId/products')(p),
    },
    placesWith(network, STOCK_RULES).length > 0 && {
      key: 'stock',
      to: solo ? locationStockPath(id, solo.kind, item.id) : networkStockPath(id),
      label: 'Облік',
      icon: ClipboardList,
      badge: 'network',
      match: (p) => at('/networks/:networkId/stock')(p) || at('/networks/:networkId/:kind/:itemId/stock')(p),
    },
    canSeeCustomers(network) && { key: 'customers', to: customersPath(id), label: 'Покупці', icon: Users },
    // «Графік» (власник 2026-12-13): працівник бачить свій графік, власник — графік людей і години роботи точок
    { key: 'schedule', to: schedulePath(id), label: 'Графік', icon: CalendarDays, badge: 'schedule' },
  ])
  // ліва панель — як була (рішення власника 2026-11-30)
  const money = own([
    // «Контрагенти» (власник 2026-12-18): постачальники й покупці-підприємці одним списком; у вузькому меню (64px) — «Партнери»
    (canSuppliers(network) || canSeePartners(network)) && { key: 'suppliers', to: suppliersPath(id), label: 'Контрагенти', short: 'Партнери', icon: Building2, match: (p) => p.startsWith(`/networks/${id}/counterparties`) || p.startsWith(`/networks/${id}/suppliers`) },
    // «Звіти» — підсумки продажу (власник 2026-12-12): де людина бачить виручку
    placesWith(network, ['revenue'], ['stores']).length > 0 && { key: 'reports', to: reportsPath(id), label: 'Звіти', icon: BarChart3 },
  ])
  const fill = (items) => items.map((x) => ({ match: (p) => p === x.to || p.startsWith(`${x.to}/`), ...x }))
  return [
    { key: 'main', items: fill(main) },
    { key: 'money', title: 'Гроші', items: fill(money) },
  ].filter((g) => g.items.length)
}

/**
 * Куди відкрити бізнес: перший розділ меню (працівнику — «Каса»); власнику, який ще не вибрав робоче місце, — наступний («Чеки»),
 * щоб не питати щоразу, де він працює. null — розділів немає.
 */
export function landingOf(network, saleStoreId = null) {
  const items = menuOf(network, saleStoreId).flatMap((g) => g.items)
  const ask = network?.access?.isOwner && !soloOf(network) && !saleStoreId
  return ((ask && items.find((x) => x.key !== 'sale')) || items[0])?.to ?? null
}
