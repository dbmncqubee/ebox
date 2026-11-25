/**
 * Налаштування мережі — ОДИН список для лівої панелі ПК (components/app/app-menu SettingsNav) і сторінки-списку телефона й планшета
 * (pages/settings-page). Порядок — як у великих (Shopify, Discord, Google Admin, Microsoft 365): спершу сам бізнес і його точки →
 * люди → продаж → історія; щоденна робота (Каса, Чеки, Товари, Облік, Покупці, Гроші) — у головному меню, тут її немає
 * (рішення власника 2026-11-25). Показуємо лише те, на що в людини є правила.
 */
import { Archive, BadgePercent, Clock, Coins, Contact, History, Printer, Receipt, Settings2, Store, Warehouse } from 'lucide-react'

import { canSeeJournal } from '@/lib/journal'
import { canSeePeople, canSeePoints, landingOf } from '@/lib/menu'
import { can, canEditLocationIn, canNetwork, soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { archivePath, journalPath, peoplePath, pointSettingsPath, pointsPath, settingsPath } from '@/lib/routes'

const own = (list) => list.filter(Boolean)

/** Групи: [{ title, items: [{ key, to, label, hint, icon, warn?, badge?, match? }] }]; hint — що всередині (телефон, пошук). */
export function settingsMenuOf(network) {
  if (!network) return []
  const id = network.id
  const solo = soloOf(network)
  const owner = Boolean(network.access?.isOwner)
  const isStore = !solo || solo.kind === 'stores'
  const at = (section) => settingsPath(id, section)
  const has = (rule) => canNetwork(network, rule)
  // магазини без каси (закон: мінімум одна каса на магазин)
  const noCash = has('cash') ? network.stores.filter((s) => storeCashState(network, s.id) === 'none').length : 0
  const inPoints = (p) => p === pointsPath(id) || p.startsWith(`${at()}/stores/`) || p.startsWith(`${at()}/warehouses/`)
  return [
    {
      title: 'Мережа',
      items: own([
        owner && { key: 'general', to: at('general'), label: 'Загальні', hint: solo ? 'Назва, вид, видалення' : 'Назва, видалення', icon: Settings2 },
        !solo && canSeePoints(network) && { key: 'points', to: pointsPath(id), label: 'Магазини й склади', hint: 'Адреси, хто де працює, комп’ютери', icon: Store, match: inPoints },
        solo &&
          (canEditLocationIn(network, solo.kind, solo.item.id) || can(network, solo.item.id, 'editLocation')) && {
            key: 'point',
            to: pointSettingsPath(id, solo.kind, solo.item.id),
            label: solo.kind === 'stores' ? 'Магазин' : 'Склад',
            hint: 'Назва й адреса',
            icon: solo.kind === 'stores' ? Store : Warehouse,
            match: inPoints,
          },
      ]),
    },
    {
      title: 'Люди',
      items: own([
        canSeePeople(network) && { key: 'people', to: peoplePath(id), label: 'Працівники', hint: 'Хто працює, що бачить і може', icon: Contact },
        owner && { key: 'hours', to: at('hours'), label: 'Робочий час', hint: 'Спільний графік працівників', icon: Clock },
      ]),
    },
    {
      title: 'Продаж',
      items: own([
        isStore && has('cash') && { key: 'cash', to: at('cash'), label: 'Каси й термінали', hint: 'Каси з податкової, автозакриття зміни', icon: Receipt, warn: noCash },
        isStore && (has('productGroups') || has('bonuses')) && { key: 'discounts', to: at('discounts'), label: 'Знижки й бонуси', hint: 'Скільки можна знизити, бонусна програма', icon: BadgePercent },
        has('currencies') && { key: 'currencies', to: at('currencies'), label: isStore ? 'Валюти й заокруглення' : 'Валюти', hint: isStore ? 'Курси, заокруглення готівки й цін' : 'Курси', icon: Coins },
        has('print') && { key: 'print', to: at('print'), label: 'Друк', hint: 'Етикетки й вигляд чеків', icon: Printer },
      ]),
    },
    {
      title: 'Історія',
      items: own([
        canSeeJournal(network) && { key: 'journal', to: journalPath(id), label: 'Журнал', hint: 'Хто, коли й що зробив', icon: History, badge: 'journal' },
        owner && { key: 'archive', to: archivePath(id), label: 'Архів', hint: 'Закриті магазини й склади', icon: Archive },
      ]),
    },
  ].filter((g) => g.items.length)
}

/** Куди відкрити бізнес: перший розділ меню, а коли щоденних розділів немає — перша сторінка налаштувань. */
export const homeOf = (network, saleStoreId = null) => landingOf(network, saleStoreId) ?? settingsMenuOf(network)[0]?.items[0]?.to ?? null
