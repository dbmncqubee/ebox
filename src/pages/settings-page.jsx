import { useEffect, useRef, useState } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'

import { NetworkCashTab, StoreCashCard } from '@/components/networks/cash-registers'
import { NetworkFopsActions, NetworkFopsTab } from '@/components/networks/network-fops'
import { TillInfoSection } from '@/components/networks/till-info-section'
import { LinkedLocationsTab } from '@/components/networks/linked-locations-tab'
import { DeletePoint, pointEdit } from '@/components/networks/network-actions'
import { NetworkBonusTab } from '@/components/networks/network-bonus-tab'
import { NetworkCurrenciesSection } from '@/components/networks/network-currencies-tab'
import { CustomerDiscountNote, DiscountFlow, NetworkDiscountsTab } from '@/components/networks/seller-discounts'
import { PromosSection } from '@/components/networks/promos-section'
import { NetworkPrintTab } from '@/components/networks/network-print-tab'
import { NetworkRoundingTab } from '@/components/networks/network-rounding-tab'
import { MoveToNewNetwork } from '@/components/networks/network-select'
import { PlacePeopleTab } from '@/components/networks/place-people-tab'
import { PointComputers, PointWorkers } from '@/components/networks/point-work'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { HeaderSlotProvider, SettingsHeader } from '@/components/networks/settings-header'
import { StaffHoursSection } from '@/components/networks/work-hours-section'
import { NotFound } from '@/components/not-found'
import { Button } from '@/components/ui/button'
import { useNetwork } from '@/hooks/use-networks'
import { can, canCreateIn, canNetwork, locationTotal, soloOf } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { prroOf } from '@/lib/prro'
import { networkPath, pointsPath, settingsPath } from '@/lib/routes'
import { homeOf, settingsMenuOf } from '@/lib/settings-menu'
import { workplaceOf } from '@/lib/workplace'
import { cn } from '@/lib/utils'

/**
 * Розділи керування: key → { text — для чого сторінка, blocks: [{ title, text, content }], actions? — кнопки вгорі праворуч }. Люди, точки, журнал і архів — свої сторінки.
 * Назву мережі змінюють і мережу видаляють на її сторінці (pages/points-page): «✎» у заголовку й червоний блок «Видалення».
 */
const SECTIONS = {
  hours: (network) => ({ text: 'Коли працівники можуть працювати. В інший час вони можуть лише переглядати.', blocks: [{ title: 'Спільний графік', content: <StaffHoursSection network={network} /> }] }),
  fops: (network) => ({
    text: 'Хто продає в магазинах мережі. У кожного ФОП свій ключ КЕП, свої каси з податкової, свої чеки й свій ліміт доходу. Товари, залишки й покупці спільні.',
    blocks: [{ title: 'ФОП', content: <NetworkFopsTab network={network} /> }],
    actions: <NetworkFopsActions network={network} />,
  }),
  cash: (network) => ({
    text: 'Каси беремо з кабінету податкової за вашим ключем КЕП. У кожного магазину має бути хоча б одна.',
    blocks: [
      { title: 'Каси магазинів', content: <NetworkCashTab network={network} /> },
      { title: 'Що бачить продавець на касі', text: 'Ціни в списку товарів і кошику. Ціну в гривнях — завжди. Власник бачить усе.', content: <TillInfoSection network={network} /> },
    ],
  }),
  discounts: (network) => ({
    text: 'Що покупець отримує сам і скільки може знизити продавець.',
    blocks: [
      { title: 'Як рахується на касі', content: <DiscountFlow network={network} /> },
      canNetwork(network, 'productGroups') && { title: 'Акції', text: 'Знижка на період: на касі ставиться сама, без продавця.', content: <PromosSection network={network} /> },
      { title: 'Знижка покупця', content: <CustomerDiscountNote network={network} /> },
      canNetwork(network, 'productGroups') && { title: 'Знижка від продавця', content: <NetworkDiscountsTab network={network} /> },
      canNetwork(network, 'bonuses') && { title: 'Бонуси', text: 'Покупець збирає бонуси за чеки й платить ними: 1 бонус = 1 ₴.', content: <NetworkBonusTab network={network} /> },
    ],
  }),
  currencies: (network) => ({
    text: soloOf(network)?.kind === 'warehouses' ? 'Якщо закуповуєте не лише в гривні.' : 'Якщо закуповуєте чи ставите ціни не лише в гривні, і як округлювати суми.',
    blocks: [
      { title: 'Валюти', text: 'Ціну в іншій валюті програма сама переведе в гривні за курсом.', content: <NetworkCurrenciesSection network={network} /> },
      soloOf(network)?.kind !== 'warehouses' && { title: 'Заокруглення', content: <NetworkRoundingTab network={network} /> },
    ],
  }),
  print: (network) => ({
    text: 'Як виглядають етикетки з цінами й чеки — в усіх магазинах однаково. Принтер вибирають у «Моїх налаштуваннях».',
    blocks: [{ title: 'Шаблони', content: <NetworkPrintTab network={network} /> }],
  }),
}

/**
 * Сторінка пункту керування з лівої панелі (рішення власника 2026-11-26: окремих «Налаштувань» немає, пункти — одразу в панелі) —
 * на всю ширину, згори вниз (DESIGN.md «Керування мережею»): назва, одне речення, блоки. Кнопки «Зберегти» немає: усе зберігається
 * одразу, внизу — «Збережено». Текст 16, пояснення 14. Магазин чи склад — сторінка з «⋯» біля назви (змінити назву, видалити).
 */
export function SettingsPage() {
  const { networkId, section, kind, itemId } = useParams()
  const network = useNetwork(networkId)
  const items = settingsMenuOf(network).flatMap((g) => g.items)
  const point = network && (kind === 'stores' || kind === 'warehouses') ? network[kind].find((x) => x.id === itemId) : null
  const current = point ? (items.find((x) => x.key === 'points') ?? null) : section && SECTIONS[section] ? (items.find((x) => x.key === section) ?? null) : null
  const title = current ? (point ? point.name : current.label) : ''
  const key = point ? `${kind}:${itemId}` : section
  useSavedNotice(network)
  const [slot, setSlot] = useState(null)

  useEffect(() => {
    if (network) document.title = `${title} · ${network.name} — EBox`
  }, [network, title])
  // інший розділ — з початку сторінки
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [key])

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!items.length) return <Navigate to={networkPath(network.id)} replace />
  // немає такого пункту (чи сторінки «Усі налаштування», якої більше немає) — перший розділ бізнесу
  if (!current) return <Navigate to={homeOf(network, workplaceOf(network).storeId) ?? networkPath(network.id)} replace />
  const { text, blocks: all, actions = null } = point ? pointSections(network, kind, point) : SECTIONS[section](network)
  const blocks = all.filter(Boolean)
  return (
    <div className={cn(PAGE, blocks.length === 1 && 'gap-4')}>
      {/* key: інша точка — заголовок з нуля (не лишається відкритим поле назви) */}
      <SettingsHeader
        key={`head:${network.id}:${key}`}
        title={title}
        text={text}
        parent={point ? { to: pointsPath(network.id), label: current.label } : null}
        edit={point ? pointEdit(network, kind, point) : null}
        actions={actions}
        slotRef={setSlot}
      />
      {/* кнопки блоків (HeaderAction) — у шапці праворуч */}
      <HeaderSlotProvider value={slot}>
        <Blocks key={`${network.id}:${key}`} blocks={blocks} />
      </HeaderSlotProvider>
    </div>
  )
}

/** «Збережено», щойно щось змінили на сторінці: мережа змінилась одразу після дії людини (не синхронізацією). */
function useSavedNotice(network) {
  const touched = useRef(0)
  const before = useRef({ id: null, text: '' })
  useEffect(() => {
    const mark = () => {
      touched.current = Date.now()
    }
    const events = ['pointerdown', 'keydown', 'focusout']
    events.forEach((e) => window.addEventListener(e, mark, true))
    return () => events.forEach((e) => window.removeEventListener(e, mark, true))
  }, [])
  const id = network?.id ?? null
  const text = network ? JSON.stringify(network) : ''
  useEffect(() => {
    const last = before.current
    before.current = { id, text }
    if (id && last.id === id && last.text !== text && Date.now() - touched.current < 2500) showNotice({ title: 'Збережено' })
  }, [id, text])
}

/** Магазин чи склад мережі: усе на одній сторінці; під назвою — адреса («✎» — змінити), унизу — «Видалення». */
function pointSections(network, kind, item) {
  const isStore = kind === 'stores'
  const other = isStore ? 'warehouses' : 'stores'
  const canEdit = can(network, item.id, 'editLocation')
  return {
    text: item.address || (isStore ? 'Адресу магазину не вказано.' : 'Адресу складу не вказано.'),
    blocks: [
      isStore && { title: 'Сьогодні працюють', content: <PointWorkers network={network} store={item} /> },
      canNetwork(network, 'members') && { title: 'Працівники', text: isStore ? 'Хто має доступ до цього магазину.' : 'Хто має доступ до цього складу.', content: <PlacePeopleTab network={network} item={item} /> },
      // каси окремого магазину — на сторінці «Каси й термінали»
      isStore &&
        canNetwork(network, 'cash') && {
          title: 'Каси й термінали',
          content: prroOf(network) ? (
            <StoreCashCard network={network} store={item} canManage terminals />
          ) : (
            <div className="flex flex-wrap items-center gap-3">
              <p className="min-w-48 flex-1 text-sm text-muted-foreground">Каси ще не отримано з податкової.</p>
              <Button asChild>
                <Link to={settingsPath(network.id, 'cash')}>Підключити касу</Link>
              </Button>
            </div>
          ),
        },
      isStore &&
        {
          title: 'Комп’ютери магазину',
          text: 'З прив’язаного комп’ютера продають лише в цьому магазині. А телефони продавців за ним бачать, чи вони в мережі магазину.',
          content: <PointComputers network={network} store={item} />,
        },
      // зв’язувати нема з чим і створити не можна — блоку немає
      canEdit &&
        (network[other].length > 0 || canCreateIn(network, other)) && {
          title: isStore ? 'Склади, що постачають' : 'Магазини, які постачає',
          text: isStore ? 'Звідки товар переміщують у цей магазин.' : 'Куди звідси переміщують товар.',
          content: <LinkedLocationsTab network={network} kind={kind} item={item} />,
        },
        network.access?.isOwner &&
        locationTotal(network) > 1 && {
          title: 'Винести в нову мережу',
          text: `${isStore ? 'Магазин' : 'Склад'} стане окремим бізнесом зі своїм меню й налаштуваннями.`,
          content: <MoveToNewNetwork network={network} kind={kind} item={item} />,
        },
      can(network, item.id, 'deleteLocation') && { title: 'Видалення', danger: true, content: <DeletePoint network={network} kind={kind} item={item} /> },
    ],
  }
}
