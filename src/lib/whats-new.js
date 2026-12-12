import { useSyncExternalStore } from 'react'
import { BarChart3, Banknote, Coins, Building2, FileSpreadsheet, Globe, Layers, Monitor, PackageMinus, Pin, ScanLine, ShieldCheck, Smartphone, Tag } from 'lucide-react'

/**
 * «Що нового» (власник 2026-12-12, варіант A «Сторінка»): ОДНА стрічка оновлень для сайту, телефона й програми для Windows.
 * У кожного запису — де він є (where): 'all' — усюди (опис один для всіх), 'win' — лише програма для Windows,
 * 'web' — лише сайт (головна, вхід), 'phone' — лише телефон. Запис «Усюди» видно в кожному фільтрі сторінки.
 *
 * НОВИЙ ЗАПИС — ПРИ КОЖНІЙ ВИКЛАДЦІ з помітною для людей зміною: угорі списку (нові зверху), id — унікальний і незмінний
 * (за ним пристрій пам’ятає, що вже бачив). Коротко, лише головне, людською мовою — без «виправлено баг у …».
 * Технічні правки (відступи, внутрішнє) — не пишемо.
 */
export const WHERE = {
  all: { label: 'Усюди', icon: Layers },
  win: { label: 'Програма для Windows', icon: Monitor },
  web: { label: 'Сайт', icon: Globe },
  phone: { label: 'Телефон', icon: Smartphone },
}

export const WHATS_NEW = [
  {
    id: '2026-12-12-invoice-receipt',
    date: '2026-12-12',
    where: 'all',
    icon: FileSpreadsheet,
    title: 'Прихід з накладної — з файлу',
    text: 'У приході — кнопка «З накладної»: виберіть файл накладної від постачальника. На сайті (з комп’ютера й телефона) — Excel, CSV чи PDF з програми постачальника, у програмі для Windows — Excel і CSV. EBox бере з файлу лише таблицю товарів (реквізити, адреси й телефони пропускає) і звіряє кожен рядок зі своїми товарами за штрихкодом, артикулом, назвою й сумою: «Знайдено», «Перевірити» або «Новий». Сумнівне можна виправити вручну, непотрібне — прибрати. Нові товари з’являються лише після «Додати в прихід», ціну продажу можна вказати пізніше. Файл читається у вашому браузері й нікуди не надсилається.',
  },
  {
    id: '2026-12-12-stock-money-uah',
    date: '2026-12-12',
    where: 'all',
    icon: Banknote,
    title: 'Суми в «Обліку» ще й у гривнях',
    text: 'У замовленні, приході, переоцінці, поверненні й інших документах ціни в доларах чи євро тепер показано й у гривнях за курсом мережі — як на сторінці «Товари». У замовленні зліва з’явився стовпець «Закупівля». Кілька валют в одному документі — головна сума в гривнях. У переоцінці стара ціна, а в списанні ціна закупівлі — теж поле, лише для читання; у списанні видно й суму кожного рядка.',
  },
  {
    id: '2026-12-12-rounding-d',
    date: '2026-12-12',
    where: 'all',
    icon: Coins,
    title: 'Заокруглення ціни зі знижкою й готівки',
    text: 'У «Заокругленні» — новий перемикач «Ціна зі знижкою — теж за правилом цін»: ціна після знижки округлюється тим самим кроком, але завжди вниз, на користь покупця (130 ₴ − 7 % = 120,90 → 120 ₴). Готівкою тепер — до 10 коп., як вимагає закон; карткою — точна сума.',
  },
  {
    id: '2026-12-12-safe-till',
    date: '2026-12-12',
    where: 'all',
    icon: ShieldCheck,
    title: 'Надійніша каса',
    text: 'Повторне «Оплатити» після обриву зв’язку не створює другого чека. Каса без ДПС не продає — підключіть ПРРО, можна й у тестовому режимі. Зміну EBox закриває сам з Z-звітом: за часом магазину або через 23 години. Повернення на картку — лише за чеком і не більше сплаченого.',
  },
  {
    id: '2026-12-12-pinned-header',
    date: '2026-12-12',
    where: 'all',
    icon: Pin,
    title: 'Шапка сторінки на місці',
    text: 'Шлях угорі («Мережі › … › Робочий час»), назва й кнопки сторінки та кнопки періоду у «Звітах» більше не прокручуються — гортається лише вміст під ними.',
  },
  {
    id: '2026-12-12-networks',
    date: '2026-12-12',
    where: 'all',
    icon: Building2,
    title: 'Сторінка «Мережі»',
    text: 'Усі ваші мережі в одному місці — у списку мережі вгорі панелі. У кожної своя сторінка: назва, робочий час, «Ділитися назвами товарів» і видалення.',
  },
  {
    id: '2026-12-12-reports',
    date: '2026-12-12',
    where: 'all',
    icon: BarChart3,
    title: 'Звіти',
    text: 'Виторг і прибуток за день, тиждень чи місяць, які товари продаються найкраще. На вкладці «Чеки» — фіскальні, не фіскальні й тестові окремо.',
  },
  {
    id: '2026-12-12-reprice',
    date: '2026-12-12',
    where: 'all',
    icon: Tag,
    title: 'Переоцінка в «Обліку»',
    text: 'Нові ціни на кілька товарів одним документом. Подорожчала закупівля в приході — EBox сам підкаже, що варто переоцінити.',
  },
  {
    id: '2026-12-12-supplier-return',
    date: '2026-12-12',
    where: 'all',
    icon: PackageMinus,
    title: 'Повернення постачальнику',
    text: 'Повернути товар постачальнику — документом з друком, залишки зменшуються самі.',
  },
  {
    id: '2026-12-10-camera-scanner',
    date: '2026-12-10',
    where: 'phone',
    icon: ScanLine,
    title: 'Сканер камерою',
    text: 'Читає штрихкод майже миттєво, без хибних сканів; є ліхтарик і картка товару.',
  },
  {
    id: '2026-12-10-phone-terminal',
    date: '2026-12-10',
    where: 'all',
    icon: Smartphone,
    title: 'Телефон як термінал каси',
    text: 'Телефон підключається до каси QR-кодом — без пошуку «тієї самої мережі».',
  },
  {
    id: '2026-12-09-win-0154',
    date: '2026-12-09',
    where: 'win',
    icon: Monitor,
    title: 'Програма для Windows 0.1.54',
    text: 'Новий значок EBox у треї, на панелі завдань і в установнику.',
  },
  {
    id: '2026-12-09-excel-import',
    date: '2026-12-09',
    where: 'all',
    icon: FileSpreadsheet,
    title: 'Товари з Excel інших програм',
    text: 'Файли з Checkbox, Prom, Poster, Horoshop і 1С — стовпці впізнаються самі.',
  },
  {
    id: '2026-12-09-live-numbers',
    date: '2026-12-09',
    where: 'web',
    icon: Globe,
    title: 'Живі цифри на головній',
    text: 'Скільки людей працює в EBox і скільки продажів за день — з графіком за 14 днів.',
  },
  {
    id: '2026-12-08-win-0152',
    date: '2026-12-08',
    where: 'win',
    icon: Monitor,
    title: 'Програма для Windows 0.1.52',
    text: 'Ставиться в папку користувача — оновлення більше не просять дозволу адміністратора.',
  },
]

/** Записи, згруповані за днем (нові зверху): [{ date, items }]. */
export function whatsNewByDay(list = WHATS_NEW) {
  const days = []
  for (const item of list) {
    const last = days[days.length - 1]
    if (last?.date === item.date) last.items.push(item)
    else days.push({ date: item.date, items: [item] })
  }
  return days
}

/* ---------- що вже бачили на ЦЬОМУ пристрої ---------- */

const SEEN_KEY = 'ebox.whatsNew.seen'
const listeners = new Set()

function readSeen() {
  try {
    return localStorage.getItem(SEEN_KEY)
  } catch {
    return null
  }
}

/**
 * Скільки записів новіші за останній переглянутий. Ще не відкривали стрічку на цьому пристрої (чи запис, який бачили,
 * прибрали) — новим вважаємо лише останнє оновлення (усі записи найновішого дня), а не всю історію.
 */
export function unseenCount(seenId = readSeen()) {
  const index = WHATS_NEW.findIndex((x) => x.id === seenId)
  if (index !== -1) return index
  const latest = WHATS_NEW[0]?.date
  return WHATS_NEW.filter((x) => x.date === latest).length
}

/** Відкрили «Що нового» — усе прочитано (мітка «Нове» в меню зникає). */
export function markWhatsNewSeen() {
  const latest = WHATS_NEW[0]?.id
  if (!latest || readSeen() === latest) return
  try {
    localStorage.setItem(SEEN_KEY, latest)
  } catch {
    // приватний режим без сховища — мітка просто лишиться
  }
  listeners.forEach((fn) => fn())
}

function subscribe(fn) {
  listeners.add(fn)
  const onStorage = (event) => event.key === SEEN_KEY && fn()
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(fn)
    window.removeEventListener('storage', onStorage)
  }
}

/** Є непрочитані записи «Що нового» на цьому пристрої (синій кружок у рядку «Сповіщень», на дзвіночку й на «Сповіщеннях» у «Ще»). */
export function useWhatsNewUnseen() {
  return useSyncExternalStore(subscribe, () => unseenCount() > 0, () => false)
}

export const WHATS_NEW_PATH = '/whats-new'
