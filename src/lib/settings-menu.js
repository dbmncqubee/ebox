/**
 * Меню налаштувань мережі (рішення власника 2026-11-25): усе — сторінками, а список — у лівій панелі (components/app/app-menu SettingsNav);
 * телефон і планшет — той самий список на сторінці «Налаштування мережі» (pages/settings-page). Вікон налаштувань немає.
 * Показуємо лише те, на що в людини є правила.
 */
import { BadgePercent, CircleDollarSign, Coins, Gift, Printer, Receipt, Settings2, Store, Warehouse } from 'lucide-react'

import { can, canCreateIn, canEditLocationIn, canNetwork, soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { pointSettingsPath, settingsPath } from '@/lib/routes'

const own = (list) => list.filter(Boolean)

/** Групи меню: [{ title, items: [{ key, to, label, icon, warn? }], add? }]; add — які точки людина може додати (види); key точки — «stores:<id>» / «warehouses:<id>». */
export function settingsMenuOf(network) {
  if (!network) return []
  const solo = soloOf(network)
  const isStore = !solo || solo.kind === 'stores'
  const at = (section) => settingsPath(network.id, section)
  // магазини без каси (закон: мінімум одна каса на магазин)
  const noCash = canNetwork(network, 'cash') ? network.stores.filter((s) => storeCashState(network, s.id) === 'none').length : 0
  const points = ['stores', 'warehouses'].flatMap((kind) =>
    network[kind]
      .filter((x) => canEditLocationIn(network, kind, x.id) || (solo && can(network, x.id, 'editLocation')))
      .map((x) => ({ key: `${kind}:${x.id}`, to: pointSettingsPath(network.id, kind, x.id), label: solo ? (kind === 'stores' ? 'Магазин' : 'Склад') : x.name, icon: kind === 'stores' ? Store : Warehouse }))
  )
  return [
    { title: 'Мережа', items: own([network.access?.isOwner && { key: 'general', to: at('general'), label: 'Загальні', icon: Settings2 }, ...(solo ? points : [])]) },
    {
      title: 'Каса й оплата',
      items: own([
        isStore && canNetwork(network, 'cash') && { key: 'cash', to: at('cash'), label: solo ? 'Каси й термінали' : 'Каси', icon: Receipt, warn: noCash },
        canNetwork(network, 'currencies') && { key: 'currencies', to: at('currencies'), label: 'Валюти', icon: Coins },
        isStore && canNetwork(network, 'currencies') && { key: 'rounding', to: at('rounding'), label: 'Заокруглення', icon: CircleDollarSign },
      ]),
    },
    {
      title: 'Продаж',
      items: own([
        isStore && canNetwork(network, 'productGroups') && { key: 'discounts', to: at('discounts'), label: 'Знижки', icon: BadgePercent },
        isStore && canNetwork(network, 'bonuses') && { key: 'bonuses', to: at('bonuses'), label: 'Бонуси', icon: Gift },
        canNetwork(network, 'print') && { key: 'print', to: at('print'), label: 'Друк', icon: Printer },
      ]),
    },
    { title: 'Магазини й склади', items: solo ? [] : points, add: ['stores', 'warehouses'].filter((kind) => canCreateIn(network, kind)) },
  ].filter((g) => g.items.length)
}
