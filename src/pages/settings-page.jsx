import { useEffect, useRef, useState } from 'react'
import { Navigate, useParams } from 'react-router-dom'
import { BadgePercent, Calculator, Coins, Eye, Gift, UserRound } from 'lucide-react'

import { TillInfoSection } from '@/components/networks/till-info-section'
import { NetworkBonusTab } from '@/components/networks/network-bonus-tab'
import { NetworkCurrenciesSection } from '@/components/networks/network-currencies-tab'
import { CustomerDiscountNote, DiscountFlow, NetworkDiscountsTab } from '@/components/networks/seller-discounts'
import { PromosSection } from '@/components/networks/promos-section'
import { NetworkPrintTab } from '@/components/networks/network-print-tab'
import { NetworkRoundingTab, roundingSummary } from '@/components/networks/network-rounding-tab'
import { ProductNamesShare } from '@/components/networks/product-names-share'
import { pointPartTitle, PointView } from '@/components/networks/point-page'
import { Blocks, PAGE } from '@/components/networks/settings-blocks'
import { HeaderSlotProvider, SettingsHeader } from '@/components/networks/settings-header'
import { NotFound } from '@/components/not-found'
import { SummarySwitchRow, useOpenBlock, useSubCrumbs } from '@/components/summary'
import { bonusProgramOf } from '@/lib/bonus-core'
import { groupsOf, kyivDay, policyOf, promosOf } from '@/lib/discounts'
import { setTillInfo, TILL_INFO_FIELDS, tillInfoOf } from '@/lib/till-info'
import { useNetwork } from '@/hooks/use-networks'
import { canNetwork, soloOf } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { networkPath } from '@/lib/routes'
import { homeOf, settingsMenuOf } from '@/lib/settings-menu'
import { workplaceOf } from '@/lib/workplace'
import { cn } from '@/lib/utils'

const num = (v) => String(v).replace('.', ',')

/** Стани розділів для зведення (components/summary): коротко, що зараз налаштовано. */
function promosStatus(network) {
  const all = promosOf(network)
  if (!all.length) return 'Немає акцій'
  const today = kyivDay()
  const now = all.filter((p) => p.on && p.from <= today && today <= p.to).length
  return [now ? `Діють зараз: ${now}` : 'Зараз жодна не діє', `усього ${all.length}`].join(' · ')
}
function sellerStatus(network) {
  const policy = policyOf(network)
  if (!policy.enabled) return 'Продавець не знижує'
  const limit = policy.maxPercent != null ? `До ${num(policy.maxPercent)} %` : policy.maxAmount != null ? `До ${num(policy.maxAmount)} ₴ за од.` : 'Без меж'
  const exceptions = groupsOf(network).filter((g) => g.discount.mode !== 'inherit').length
  return [limit, policy.notBelowCost && 'не нижче закупівлі', exceptions && `винятків: ${exceptions}`].filter(Boolean).join(' · ')
}
function bonusStatus(network) {
  const b = bonusProgramOf(network)
  if (!b.enabled) return 'Вимкнено'
  return b.type === 'percent' ? `${num(b.percent)} % з чека` : `${num(b.amount)} бонусів за чек`
}
function currenciesStatus(network) {
  const codes = (network.currencies ?? []).map((c) => c.code)
  return codes.length ? `Гривня, ${codes.join(', ')}` : 'Лише гривня'
}

/**
 * Розділи керування: key → { text — для чого сторінка, blocks: [{ title, text, content, key?, summary? }], actions? — кнопки
 * вгорі праворуч }. summary — розділ у спокої рядком зведення, натиск — його підсторінка «Сторінка › Розділ» (власник 2026-12-09).
 * Люди, точки, журнал і архів — свої сторінки.
 * Назву мережі змінюють і мережу видаляють на її сторінці (pages/points-page): «✎» у заголовку й червоний блок «Видалення».
 */
const SECTIONS = {
  discounts: (network) => ({
    text: 'Що покупець отримує сам і скільки може знизити продавець.',
    // зведення (що налаштовано) — угорі; під ним — як це рахується на касі й де знижка покупця (2026-12-09)
    blocks: [
      canNetwork(network, 'productGroups') && {
        title: 'Акції',
        key: 'promos',
        text: 'Знижка на період: на касі ставиться сама, без продавця.',
        summary: { icon: BadgePercent, status: promosStatus(network) },
        content: <PromosSection network={network} />,
      },
      canNetwork(network, 'productGroups') && {
        title: 'Знижка від продавця',
        key: 'seller',
        summary: { icon: UserRound, status: sellerStatus(network) },
        content: <NetworkDiscountsTab network={network} />,
      },
      canNetwork(network, 'bonuses') && {
        title: 'Бонуси',
        key: 'bonuses',
        text: 'Покупець збирає бонуси за чеки й платить ними: 1 бонус = 1 ₴.',
        summary: { icon: Gift, status: bonusStatus(network) },
        content: <NetworkBonusTab network={network} />,
      },
      { title: 'Як рахується на касі', content: <DiscountFlow network={network} states={false} /> },
      { title: 'Знижка покупця', content: <CustomerDiscountNote network={network} /> },
    ],
  }),
  currencies: (network) => ({
    text: soloOf(network)?.kind === 'warehouses' ? 'Якщо закуповуєте не лише в гривні.' : 'Якщо закуповуєте чи ставите ціни не лише в гривні, і як округлювати суми.',
    blocks: [
      {
        title: 'Валюти',
        key: 'currencies',
        text: 'Ціну в іншій валюті програма сама переведе в гривні за курсом.',
        summary: { icon: Coins, status: currenciesStatus(network) },
        content: <NetworkCurrenciesSection network={network} />,
      },
      // з колишньої сторінки «Каси й термінали» (2026-12-01): ціна у валюті — про валюти; перемикач — рядком просто у зведенні
      soloOf(network)?.kind !== 'warehouses' &&
        canNetwork(network, 'cash') && {
          title: 'Що бачить продавець на касі',
          key: 'till',
          content: <TillInfoSection network={network} />,
          summary: {
            inline: TILL_INFO_FIELDS.map((f) => (
              <SummarySwitchRow key={f.key} icon={Eye} title={f.label} status={f.description} checked={tillInfoOf(network)[f.key]} onChange={(v) => setTillInfo(network.id, f.key, v)} />
            )),
          },
        },
      soloOf(network)?.kind !== 'warehouses' && {
        title: 'Заокруглення',
        key: 'rounding',
        summary: { icon: Calculator, status: roundingSummary(network) },
        content: <NetworkRoundingTab network={network} />,
      },
    ],
  }),
  print: (network) => ({
    text: 'Як виглядають етикетки з цінами й чеки — в усіх магазинах однаково. Принтер вибирають у «Моїх налаштуваннях».',
    blocks: [{ title: 'Шаблони', content: <NetworkPrintTab network={network} /> }],
  }),
  // підказки назв за штрихкодом між мережами (власник 2026-12-09)
  names: (network) => ({
    text: 'Вписали штрихкод нового товару — під полем видно, як цей товар називають інші магазини. Вибирати не обов’язково.',
    blocks: [{ title: 'Підказки', content: <ProductNamesShare network={network} /> }],
  }),
}

/**
 * Сторінка пункту керування з лівої панелі (рішення власника 2026-11-26: окремих «Налаштувань» немає, пункти — одразу в панелі) —
 * на всю ширину, згори вниз (DESIGN.md «Керування мережею»): назва, одне речення, блоки. Кнопки «Зберегти» немає: усе зберігається
 * одразу, внизу — «Збережено». Текст 16, пояснення 14. Магазин чи склад — зведення й підсторінки (components/networks/point-page).
 */
export function SettingsPage() {
  const { networkId, section, kind, itemId, part, sub } = useParams()
  const network = useNetwork(networkId)
  const items = settingsMenuOf(network).flatMap((g) => g.items)
  const point = network && (kind === 'stores' || kind === 'warehouses') ? network[kind].find((x) => x.id === itemId) : null
  const current = point ? (items.find((x) => x.key === 'points') ?? null) : section && SECTIONS[section] ? (items.find((x) => x.key === section) ?? null) : null
  const partTitle = point ? pointPartTitle(network, kind, point, part) : ''
  const title = current ? (point ? [partTitle, point.name].filter(Boolean).join(' · ') : current.label) : ''
  const key = point ? `${kind}:${itemId}:${part ?? ''}:${sub ?? ''}` : section
  useSavedNotice(network)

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
  // магазин чи склад — зведення (без part) чи підсторінка; key: інша точка чи підсторінка — з нуля (не лишається відкритим поле назви)
  if (point) return <PointView key={`${network.id}:${key}`} network={network} kind={kind} item={point} partKey={part} subKey={sub} rootLabel={current.label} />
  const { text, blocks: all, actions = null } = SECTIONS[section](network)
  return <SectionPage key={`${network.id}:${key}`} title={title} text={text} actions={actions} blocks={all.filter(Boolean)} />
}

/**
 * Сторінка розділу: назва → речення → розділи (зі summary — рядками зведення). Відкрито розділ (?sub) — його підсторінка:
 * шлях «Сторінка › Розділ» → назва розділу → вміст (кнопка розділу, напр. «Додати валюту», — праворуч від назви).
 */
function SectionPage({ title, text, actions, blocks }) {
  const [slot, setSlot] = useState(null)
  const open = useOpenBlock(blocks)
  const crumbs = useSubCrumbs(title, open ?? { title: '' })
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [open])
  return (
    <div className={cn(PAGE, !open && blocks.length === 1 && 'gap-4')}>
      {open ? (
        <SettingsHeader key={`sub:${open.key}`} title={open.title} text={open.text ?? ''} crumbs={crumbs} slotRef={setSlot} />
      ) : (
        <SettingsHeader key="head" title={title} text={text} actions={actions} slotRef={setSlot} />
      )}
      {/* кнопки розділів (HeaderAction) — у шапці праворуч */}
      <HeaderSlotProvider value={slot}>{open ? open.content : <Blocks blocks={blocks} />}</HeaderSlotProvider>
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

