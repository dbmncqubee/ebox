/**
 * Меню бізнесу (рішення власника 2026-11-25): розділи — у мережі, а не в кожній її точці. «Каса» — у робочому місці людини
 * (lib/workplace), «Чеки», «Товари» й «Облік» — уся мережа з вибором точки, «Точки» — магазини й склади та хто де працює.
 * Окремий магазин чи склад (мережа з однієї точки) — те саме меню без «Точок» і без вибору точки.
 */
import { ClipboardList, History, MapPin, Package, Receipt, ShoppingCart, Truck, Users, Wallet } from 'lucide-react'
import { matchPath } from 'react-router-dom'

import { canSeeCustomers } from '@/lib/customers'
import { canFinance } from '@/lib/finance'
import { canSeeJournal } from '@/lib/journal'
import { canAny, canCreateIn, canEditLocationIn, soloOf } from '@/lib/networks'
import { canOpenNetworkSettings } from '@/lib/place-settings-context'
import {
  customersPath, financePath, journalPath, locationProductsPath, locationStockPath, networkProductsPath, networkReceiptsPath, networkSalePath, networkStockPath,
  pointsPath, receiptsPath, salePath, suppliersPath,
} from '@/lib/routes'
import { RECEIPT_RULES, STOCK_RULES } from '@/lib/rules'
import { canSuppliers } from '@/lib/suppliers'
import { sellStores } from '@/lib/workplace'

const KINDS = ['stores', 'warehouses']

/** Точки мережі, де людина має хоч одне з правил: [{ key: 'stores:<id>', kind, item }]. */
export const placesWith = (network, rules, kinds = KINDS) =>
  network ? kinds.flatMap((kind) => network[kind].filter((x) => canAny(network, x.id, rules)).map((x) => ({ key: `${kind}:${x.id}`, kind, item: x }))) : []

/** «Точки» бачить той, хто їх налаштовує, створює чи веде людей і каси мережі. */
export const canSeePoints = (network) =>
  Boolean(
    network &&
      !soloOf(network) &&
      (network.access?.isOwner || canOpenNetworkSettings(network) || KINDS.some((kind) => canCreateIn(network, kind) || network[kind].some((x) => canEditLocationIn(network, kind, x.id))))
  )

const at = (pattern) => (pathname) => Boolean(matchPath({ path: pattern, end: false }, pathname))

/**
 * Меню мережі чи окремої точки групами: [{ title, items: [{ key, to, label, icon, match(pathname), badge: 'network' | 'journal' | null }] }].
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
  ])
  const money = own([
    canSuppliers(network) && { key: 'suppliers', to: suppliersPath(id), label: 'Постачальники', icon: Truck },
    canFinance(network) && { key: 'finance', to: financePath(id), label: 'Фінанси', icon: Wallet },
  ])
  const manage = own([
    canSeePoints(network) && { key: 'points', to: pointsPath(id), label: 'Точки', icon: MapPin },
    canSeeJournal(network) && { key: 'journal', to: journalPath(), label: 'Журнал', icon: History, badge: 'journal' },
  ])
  const fill = (items) => items.map((x) => ({ match: (p) => p === x.to || p.startsWith(`${x.to}/`), ...x }))
  return [
    { title: '', items: fill(main) },
    { title: 'Гроші', items: fill(money) },
    { title: 'Керування', items: fill(manage) },
  ].filter((g) => g.items.length)
}

/**
 * Куди відкрити бізнес: перший розділ меню (працівнику — «Каса»); власнику, який ще не вибрав робоче місце, — наступний («Чеки»),
 * щоб не питати щоразу, де він працює; без «Журналу» — він спільний. null — розділів немає.
 */
export function landingOf(network, saleStoreId = null) {
  const items = menuOf(network, saleStoreId).flatMap((g) => g.items).filter((x) => x.key !== 'journal')
  const ask = network?.access?.isOwner && !soloOf(network) && !saleStoreId
  return ((ask && items.find((x) => x.key !== 'sale')) || items[0])?.to ?? null
}
