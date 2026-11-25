/**
 * Налаштування мережі — ОДИН список для лівої панелі ПК (components/app/app-menu SettingsNav) і сторінки-списку телефона й планшета
 * (pages/settings-page). Порядок — як у великих (Shopify, Discord, Google Admin, Microsoft 365): спершу сам бізнес і його точки →
 * люди → продаж → історія; щоденна робота (Каса, Чеки, Товари, Облік, Покупці, Гроші) — у головному меню, тут її немає
 * (рішення власника 2026-11-25). Назви — звичайними словами, без «Загальні» й «Друк»; words — як ще це називають (пошук).
 * Показуємо лише те, на що в людини є правила. Що зараз увімкнено — lib/settings-status.
 */
import { Archive, BadgePercent, Building2, Calculator, Clock, Coins, Contact, History, ReceiptText, Store, Warehouse } from 'lucide-react'

import { canSeeJournal } from '@/lib/journal'
import { canSeePeople, canSeePoints, landingOf } from '@/lib/menu'
import { can, canEditLocationIn, canNetwork, soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { archivePath, journalPath, peoplePath, pointSettingsPath, pointsPath, settingsPath } from '@/lib/routes'

const own = (list) => list.filter(Boolean)

/** Групи: [{ title, items: [{ key, to, label, hint, words, icon, warn?, badge?, match? }] }]; hint — що всередині. */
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
      title: 'Мій бізнес',
      items: own([
        owner && { key: 'general', to: at('general'), label: 'Назва мережі', hint: 'Назва, скільки точок, видалення', words: 'загальні перейменувати бізнес видалити мережу один магазин кілька точок', icon: Building2 },
        !solo && canSeePoints(network) && { key: 'points', to: pointsPath(id), label: 'Магазини й склади', hint: 'Адреси, хто де працює, комп’ютери', words: 'точки точка адреса додати магазин склад комп’ютер прив’язати постачання закрити архів перенести', icon: Store, match: inPoints },
        solo &&
          (canEditLocationIn(network, solo.kind, solo.item.id) || can(network, solo.item.id, 'editLocation')) && {
            key: 'point',
            to: pointSettingsPath(id, solo.kind, solo.item.id),
            label: solo.kind === 'stores' ? 'Магазин' : 'Склад',
            hint: 'Назва й адреса',
            words: 'точка адреса перейменувати',
            icon: solo.kind === 'stores' ? Store : Warehouse,
            match: inPoints,
          },
      ]),
    },
    {
      title: 'Люди',
      items: own([
        canSeePeople(network) && { key: 'people', to: peoplePath(id), label: 'Працівники', hint: 'Хто працює, що бачить і може', words: 'люди команда продавець касир довірений додати запросити звільнити доступ права правила', icon: Contact },
        owner && { key: 'hours', to: at('hours'), label: 'Робочий час', hint: 'Спільний графік працівників', words: 'графік години зміна вихідні розклад', icon: Clock },
      ]),
    },
    {
      title: 'Продаж',
      items: own([
        isStore && has('cash') && { key: 'cash', to: at('cash'), label: 'Каси й термінали', hint: 'Каси з податкової, закриття зміни', words: 'прро рро фіскальна податкова дпс кеп реєстратор банк термінал еквайринг картка приват z-звіт автозакриття', icon: Calculator, warn: noCash },
        isStore && (has('productGroups') || has('bonuses')) && { key: 'discounts', to: at('discounts'), label: 'Знижки й бонуси', hint: 'Скільки можна знизити, бонусна програма', words: 'знижка відсоток акція бонус кешбек покупець закупівля', icon: BadgePercent },
        has('currencies') && { key: 'currencies', to: at('currencies'), label: isStore ? 'Валюти й заокруглення' : 'Валюти', hint: isStore ? 'Курси, заокруглення готівки й цін' : 'Курси', words: 'долар євро злотий крипта біткоїн курс нбу копійки округлити округлення', icon: Coins },
        has('print') && { key: 'print', to: at('print'), label: 'Чеки й етикетки', hint: 'Як виглядають чеки, етикетки й цінники', words: 'друк шаблон цінник логотип стрічка штрихкод', icon: ReceiptText },
      ]),
    },
    {
      title: 'Історія',
      items: own([
        canSeeJournal(network) && { key: 'journal', to: journalPath(id), label: 'Журнал дій', hint: 'Хто, коли й що зробив', words: 'історія змінив видалив хто', icon: History, badge: 'journal' },
        owner && { key: 'archive', to: archivePath(id), label: 'Архів', hint: 'Закриті магазини й склади', words: 'відновити закриті повернути', icon: Archive },
      ]),
    },
  ].filter((g) => g.items.length)
}

/** Куди відкрити бізнес: перший розділ меню, а коли щоденних розділів немає — перша сторінка налаштувань. */
export const homeOf = (network, saleStoreId = null) => landingOf(network, saleStoreId) ?? settingsMenuOf(network)[0]?.items[0]?.to ?? null
