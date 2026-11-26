/**
 * Керування мережею — у лівій панелі одразу, без окремих «Налаштувань» (рішення власника 2026-11-26: «щоб налаштувань не було,
 * усе одразу в лівій панелі, просто відсортуй»). Групи під щоденною роботою (lib/menu): «Мережа» (точки й люди) → «Продаж»
 * (каси, знижки, валюти, вигляд чеків) → «Історія». Назву мережі й точки змінюють і видаляють із меню «⋯» біля назви
 * (components/networks/network-actions). Показуємо лише те, на що в людини є правила; words — як ще це називають (пошук).
 */
import { Archive, BadgePercent, Calculator, Clock, Coins, Contact, History, ReceiptText, Store } from 'lucide-react'

import { canSeeJournal } from '@/lib/journal'
import { canSeePeople, canSeePoints, landingOf, menuOf } from '@/lib/menu'
import { canNetwork, soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { archivePath, journalPath, peoplePath, pointsPath, settingsPath } from '@/lib/routes'

const own = (list) => list.filter(Boolean)

/** Групи: [{ key, title, items: [{ key, to, label, short, hint, words, icon, warn?, badge?, match? }] }]; short — підпис у вузькій панелі. */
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
      key: 'team',
      title: 'Мережа',
      items: own([
        !solo && canSeePoints(network) && { key: 'points', to: pointsPath(id), label: 'Магазини й склади', short: 'Точки', hint: 'Адреси, хто де працює, комп’ютери', words: 'точки точка адреса додати магазин склад комп’ютер прив’язати постачання закрити перенести', icon: Store, match: inPoints },
        canSeePeople(network) && { key: 'people', to: peoplePath(id), label: 'Працівники', short: 'Люди', hint: 'Хто працює, що бачить і може', words: 'люди команда продавець касир довірений додати запросити звільнити доступ права правила', icon: Contact },
        owner && { key: 'hours', to: at('hours'), label: 'Робочий час', short: 'Графік', hint: 'Спільний графік працівників', words: 'графік години зміна вихідні розклад', icon: Clock },
      ]),
    },
    {
      key: 'selling',
      title: 'Продаж',
      items: own([
        isStore && has('cash') && { key: 'cash', to: at('cash'), label: 'Каси й термінали', short: 'Каси', hint: 'Каси з податкової, закриття зміни', words: 'прро рро фіскальна податкова дпс кеп реєстратор банк термінал еквайринг картка приват z-звіт автозакриття', icon: Calculator, warn: noCash },
        isStore && (has('productGroups') || has('bonuses')) && { key: 'discounts', to: at('discounts'), label: 'Знижки й бонуси', short: 'Знижки', hint: 'Скільки можна знизити, бонусна програма', words: 'знижка відсоток акція бонус кешбек покупець закупівля', icon: BadgePercent },
        has('currencies') && { key: 'currencies', to: at('currencies'), label: isStore ? 'Валюти й заокруглення' : 'Валюти', short: 'Валюти', hint: isStore ? 'Курси, заокруглення готівки й цін' : 'Курси', words: 'долар євро злотий крипта біткоїн курс нбу копійки округлити округлення', icon: Coins },
        has('print') && { key: 'print', to: at('print'), label: 'Вигляд чеків і етикеток', short: 'Друк', hint: 'Як виглядають чеки, етикетки й цінники', words: 'друк шаблон цінник логотип стрічка штрихкод чек етикетка', icon: ReceiptText },
      ]),
    },
    {
      key: 'history',
      title: 'Історія',
      items: own([
        canSeeJournal(network) && { key: 'journal', to: journalPath(id), label: 'Журнал дій', short: 'Журнал', hint: 'Хто, коли й що зробив', words: 'історія змінив видалив хто', icon: History, badge: 'journal' },
        owner && { key: 'archive', to: archivePath(id), label: 'Архів', short: 'Архів', hint: 'Закриті магазини й склади', words: 'відновити закриті повернути', icon: Archive },
      ]),
    },
  ].filter((g) => g.items.length)
}

/** Уся ліва панель бізнесу згори вниз: щоденна робота (lib/menu) → керування. */
export const panelGroupsOf = (network, saleStoreId = null) => [...menuOf(network, saleStoreId), ...settingsMenuOf(network)]

/** Куди відкрити бізнес: перший розділ меню, а коли щоденних розділів немає — перший пункт керування. */
export const homeOf = (network, saleStoreId = null) => landingOf(network, saleStoreId) ?? settingsMenuOf(network)[0]?.items[0]?.to ?? null
