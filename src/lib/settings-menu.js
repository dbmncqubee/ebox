/**
 * Керування мережею — у лівій панелі одразу, без окремих «Налаштувань» (рішення власника 2026-11-26: «щоб налаштувань не було,
 * усе одразу в лівій панелі, просто відсортуй»). Групи під щоденною роботою (lib/menu): «Мережа» (точки й люди) → «Продаж»
 * (каси, знижки, валюти, вигляд чеків) → «Історія» (2026-11-30 пробували одну згорнуту групу «Налаштування» — власник: «верни як було»).
 * У «Мережі» — «Магазини й склади» (навіть коли магазин один: усі точки таблицею,
 * назва мережі й видалення — там же; рішення власника 2026-11-26). Назву точки змінюють «✎» у заголовку її сторінки, видаляють —
 * червоним блоком унизу (components/networks/network-actions). Показуємо лише те, на що в людини є правила; words — як ще це називають.
 */
import { Archive, BadgePercent, Calculator, Clock, Coins, Contact, History, Landmark, ReceiptText, Store } from 'lucide-react'

import { fopsOf } from '@/lib/fop-core'
import { fopLimit, LIMIT_WARN } from '@/lib/fops'
import { canSeeJournal } from '@/lib/journal'
import { canSeePeople, canSeePoints, landingOf, menuOf } from '@/lib/menu'
import { can, canNetwork, soloOf } from '@/lib/networks'
import { storeCashState } from '@/lib/prro'
import { archivePath, journalPath, peoplePath, pointsPath, settingsPath } from '@/lib/routes'

const own = (list) => list.filter(Boolean)

/** Сторінку мережі бачить той, хто налаштовує точки (власник, каси мережі, створює чи змінює точки); окремий магазин — і той, хто змінює його назву. */
export const canSeeNetworkPage = (network) => {
  if (!network) return false
  const solo = soloOf(network)
  return Boolean(network.access?.isOwner || (solo ? can(network, solo.item.id, 'editLocation') : canSeePoints(network)))
}

/**
 * Групи: [{ key, title, items: [{ key, to, label, short, hint, words, icon, warn?, badge?, match?, sub? }] }]; short — підпис у вузькій
 * панелі, sub — магазин чи склад під мережею (у вузькій панелі їх немає, лише сама мережа).
 */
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
  // ФОП, що дійшли до 80 % ліміту доходу (network.fopTax бачать власник і правило «ФОП мережі»)
  const nearLimit = owner || has('fops') ? fopsOf(network).filter((f) => (fopLimit(network, f.id)?.share ?? 0) >= LIMIT_WARN).length : 0
  const page = canSeeNetworkPage(network)
  return [
    {
      key: 'team',
      title: 'Мережа',
      items: own([
        // завжди «Магазини й склади», навіть коли магазин один (рішення власника 2026-11-26): усі точки — таблицею на сторінці
        page && {
          key: 'points',
          to: pointsPath(id),
          label: 'Магазини й склади',
          short: 'Точки',
          hint: 'Усі магазини й склади, назва мережі, видалення',
          words: 'мережа назва перейменувати видалити точки точка адреса додати магазин склад',
          icon: Store,
          match: (p) => p === pointsPath(id) || p.startsWith(`${at()}/stores/`) || p.startsWith(`${at()}/warehouses/`),
        },
        canSeePeople(network) && { key: 'people', to: peoplePath(id), label: 'Працівники', short: 'Люди', hint: 'Хто працює, що бачить і може', words: 'люди команда продавець касир довірений додати запросити звільнити доступ права правила', icon: Contact },
        owner && { key: 'hours', to: at('hours'), label: 'Робочий час', short: 'Графік', hint: 'Спільний графік працівників', words: 'графік години зміна вихідні розклад', icon: Clock },
      ]),
    },
    {
      key: 'selling',
      title: 'Продаж',
      items: own([
        // хто продає: ФОП власника і підключені (напр. сестри) — лише власник (lib/fop-core)
        isStore && (owner || has('fops')) && { key: 'fops', to: at('fops'), label: 'ФОП мережі', short: 'ФОП', hint: 'Хто продає, доходи й ліміти ФОП', words: 'фоп підприємець сестра ліміт єдиний податок кілька фоп ключ кеп рнокпп', icon: Landmark, warn: nearLimit },
        isStore && has('cash') && { key: 'cash', to: at('cash'), label: 'Каси й термінали', short: 'Каси', hint: 'Каси з податкової, закриття зміни', words: 'прро рро фіскальна податкова дпс кеп реєстратор банк термінал еквайринг картка приват z-звіт автозакриття', icon: Calculator, warn: noCash },
        isStore && (has('productGroups') || has('bonuses')) && { key: 'discounts', to: at('discounts'), label: 'Знижки й бонуси', short: 'Знижки', hint: 'Акції, скільки можна знизити, бонусна програма', words: 'знижка відсоток акція бонус кешбек покупець закупівля', icon: BadgePercent },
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
