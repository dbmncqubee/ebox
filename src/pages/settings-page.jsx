import { useEffect, useState } from 'react'
import { Link, Navigate, useNavigate, useParams } from 'react-router-dom'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-react'

import { ConfirmDeleteButton } from '@/components/confirm-delete-button'
import { CountBadge } from '@/components/count-badge'
import { NetworkCashTab, StoreCashCard } from '@/components/networks/cash-registers'
import { LinkedLocationsTab } from '@/components/networks/linked-locations-tab'
import { LocationGeneralTab, STORE, WAREHOUSE } from '@/components/networks/location-dialogs'
import { NetworkBonusTab } from '@/components/networks/network-bonus-tab'
import { NetworkCurrenciesSection } from '@/components/networks/network-currencies-tab'
import { NetworkGeneralTab } from '@/components/networks/network-general-tab'
import { NetworkDiscountsTab } from '@/components/networks/network-groups-tab'
import { NetworkPrintTab } from '@/components/networks/network-print-tab'
import { NetworkRoundingTab } from '@/components/networks/network-rounding-tab'
import { PlacePeopleTab } from '@/components/networks/place-people-tab'
import { NotFound } from '@/components/not-found'
import { Page } from '@/components/page'
import { Button } from '@/components/ui/button'
import { DialogSlots } from '@/components/ui/dialog'
import { useCreatePlace } from '@/hooks/use-create-place'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useNetwork } from '@/hooks/use-networks'
import { archiveLocation, can, canCreateIn, canNetwork, deleteLocation, deleteNetwork, soloOf } from '@/lib/networks'
import { showNotice } from '@/lib/notices'
import { plural, STORE_FORMS, WAREHOUSE_FORMS } from '@/lib/plural'
import { prroOf } from '@/lib/prro'
import { networkPath, networksPath, settingsPath } from '@/lib/routes'
import { settingsMenuOf } from '@/lib/settings-menu'

/** Розділи мережі: key → вміст. */
const CONTENT = {
  general: ({ network, onSaved }) => <NetworkGeneralTab key={`${network.name}:${network.asNetwork}`} network={network} onSaved={onSaved} />,
  cash: ({ network }) => <NetworkCashTab network={network} />,
  currencies: ({ network }) => <NetworkCurrenciesSection network={network} />,
  rounding: ({ network }) => <NetworkRoundingTab network={network} />,
  discounts: ({ network }) => <NetworkDiscountsTab network={network} />,
  bonuses: ({ network }) => <NetworkBonusTab key={JSON.stringify(network.bonusProgram ?? null)} network={network} />,
  print: ({ network }) => <NetworkPrintTab network={network} />,
}

/**
 * Налаштування мережі, магазинів і складів — сторінками (рішення власника 2026-11-25). Від 1280px список розділів — у лівій панелі
 * (app-menu SettingsNav), тут — сам розділ; вужче — спершу список на весь екран, у розділі зверху «‹ Налаштування мережі».
 * Магазин чи склад — одна сторінка блоками: назва й адреса → склади, що постачають → каси й термінали → працівники → видалення.
 */
export function SettingsPage() {
  const { networkId, section, kind, itemId } = useParams()
  const network = useNetwork(networkId)
  const roomy = useMediaQuery('(min-width: 1280px)')
  const groups = settingsMenuOf(network)
  const items = groups.flatMap((g) => g.items)
  const key = kind ? `${kind}:${itemId}` : section
  const current = items.find((x) => x.key === key) ?? null
  const title = current?.label ?? 'Налаштування мережі'

  useEffect(() => {
    if (network) document.title = `${title} · ${network.name} — EBox`
  }, [network, title])

  // інший розділ — з початку сторінки
  useEffect(() => {
    window.scrollTo(0, 0)
  }, [key])

  if (!network) return <NotFound title="Мережу не знайдено" />
  if (!items.length) return <Navigate to={networkPath(network.id)} replace />
  if (!current) {
    // ПК — одразу перший розділ; телефон і планшет — список
    if (key || roomy) return <Navigate to={roomy ? items[0].to : settingsPath(network.id)} replace />
    return <SettingsList network={network} groups={groups} />
  }
  const onSaved = () => showNotice({ title: 'Збережено' })
  const Content = CONTENT[current.key]

  return (
    <Page className="gap-6">
      <header className="flex flex-col gap-3">
        {!roomy && (
          <Button asChild variant="quiet" className="self-start pl-0 has-[>svg:first-child]:pl-0">
            <Link to={settingsPath(network.id)}>
              <ChevronLeft aria-hidden="true" />
              Налаштування мережі
            </Link>
          </Button>
        )}
        <h1 className="text-2xl leading-tight font-semibold tracking-tight">{title}</h1>
      </header>
      {kind ? (
        <PointSettings key={key} network={network} kind={kind} item={network[kind].find((x) => x.id === itemId)} onSaved={onSaved} />
      ) : (
        <>
          <Block>
            <Content network={network} onSaved={onSaved} />
          </Block>
          {current.key === 'general' && <DeleteNetwork network={network} />}
        </>
      )}
    </Page>
  )
}

const ROW = 'flex min-h-12 w-full items-center gap-3 text-left text-sm outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-gs-blue'

/** Телефон і планшет: список розділів групами, як у лівій панелі ПК. */
function SettingsList({ network, groups }) {
  const openCreate = useCreatePlace()
  return (
    <Page className="gap-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl leading-tight font-semibold tracking-tight">Налаштування мережі</h1>
        <p className="text-sm text-muted-foreground">{network.name}</p>
      </div>
      {groups.map((group) => (
        <nav key={group.title} aria-label={group.title} className="flex flex-col gap-1">
          <h2 className="text-xs font-medium text-gs-900">{group.title}</h2>
          <ul className="flex flex-col divide-y divide-gs-a400 border-y border-gs-a400">
            {group.items.map((item) => (
              <li key={item.key}>
                <Link to={item.to} className={ROW}>
                  <item.icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  <span className="min-w-0 flex-1 truncate">{item.label}</span>
                  <CountBadge count={item.warn ?? 0} />
                  <ChevronRight aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                </Link>
              </li>
            ))}
            {group.add?.map((kind) => (
              <li key={kind}>
                <button type="button" aria-haspopup="dialog" className={ROW} onClick={() => openCreate(kind, network.id)}>
                  <Plus aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                  {kind === 'stores' ? 'Додати магазин' : 'Додати склад'}
                </button>
              </li>
            ))}
          </ul>
        </nav>
      ))}
    </Page>
  )
}

/** Блок сторінки: назва (якщо блоків кілька) → вміст → його кнопки праворуч унизу (DialogFooter вкладок). */
function Block({ title, children }) {
  const [slot, setSlot] = useState(null)
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      {title && <h2 className="text-base font-semibold">{title}</h2>}
      <DialogSlots footer={slot}>{children}</DialogSlots>
      <div ref={setSlot} className="empty:hidden [&>*]:p-0" />
    </section>
  )
}

/** Магазин чи склад: усе на одній сторінці блоками через лінію. */
function PointSettings({ network, kind, item, onSaved }) {
  const navigate = useNavigate()
  if (!item) return null
  const isStore = kind === 'stores'
  const config = isStore ? STORE : WAREHOUSE
  const solo = soloOf(network)
  const other = isStore ? 'warehouses' : 'stores'
  const canEdit = can(network, item.id, 'editLocation')
  const blocks = [
    <Block key="general" title={solo ? undefined : 'Назва й адреса'}>
      <LocationGeneralTab key={`${item.name}:${item.address}`} config={config} network={network} item={item} onClose={onSaved} readOnly={!canEdit} />
    </Block>,
    // зв’язувати нема з чим і створити не можна — блоку немає
    canEdit && !solo && (network[other].length > 0 || canCreateIn(network, other)) && (
      <Block key="links" title={isStore ? 'Склади, що постачають' : 'Магазини, які постачає'}>
        <LinkedLocationsTab network={network} kind={kind} item={item} />
      </Block>
    ),
    // каси окремого магазину — на сторінці «Каси й термінали»
    isStore && !solo && canNetwork(network, 'cash') && (
      <Block key="cash" title="Каси й термінали">
        {prroOf(network) ? (
          // лінію під блоком уже малює сторінка
          <div className="[&>*]:border-b-0">
            <StoreCashCard network={network} store={item} canManage terminals />
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Каси ще не отримано з ДПС — «Каси» в цьому меню.</p>
        )}
      </Block>
    ),
    !solo && canNetwork(network, 'members') && (
      <Block key="people" title="Працівники">
        <PlacePeopleTab network={network} item={item} />
      </Block>
    ),
    !solo && can(network, item.id, 'deleteLocation') && (
      <Block key="delete" title={config.deleteLabel}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="min-w-0 flex-1 text-sm text-muted-foreground">Можна перенести в архів — залишки, чеки й документи лишаться, точку можна відновити.</p>
          <ConfirmDeleteButton
            label={config.deleteLabel}
            title={config.deleteTitle(item)}
            description={config.deleteHint}
            confirmText={item.name}
            errorMessage={config.deleteError}
            onDelete={() => deleteLocation(network.id, kind, item.id)}
            onArchive={() => archiveLocation(network.id, kind, item.id)}
            archiveHint={config.archiveHint}
            onDeleted={() => navigate(settingsPath(network.id), { replace: true })}
          />
        </div>
      </Block>
    ),
  ].filter(Boolean)
  return <div className="flex flex-col gap-6 [&>*+*]:border-t [&>*+*]:border-gs-a400 [&>*+*]:pt-6">{blocks}</div>
}

/** Низ «Загальних» (власник): «Видалити мережу»; один магазин / склад — можна й у архів. */
function DeleteNetwork({ network }) {
  const navigate = useNavigate()
  const solo = soloOf(network)
  const parts = [network.stores.length > 0 && plural(network.stores.length, STORE_FORMS), network.warehouses.length > 0 && plural(network.warehouses.length, WAREHOUSE_FORMS), (network.memberIds?.length ?? 0) > 0 && 'працівників'].filter(Boolean)
  return (
    <section aria-label="Видалити мережу" className="flex flex-wrap items-center justify-between gap-3 border-t border-gs-a400 pt-6">
      <div className="flex min-w-0 flex-1 flex-col gap-1">
        <h2 className="text-base font-semibold">Видалити мережу</h2>
        <p className="text-sm text-muted-foreground">Разом із товарами, залишками, працівниками й налаштуваннями.</p>
      </div>
      <ConfirmDeleteButton
        label="Видалити мережу"
        title={`Видалити мережу «${network.name}»?`}
        description={`${parts.length ? `Разом із мережею буде видалено ${parts.join(', ')}. ` : ''}Цю дію не можна скасувати.`}
        confirmText={network.name}
        errorMessage="Не вдалося видалити мережу. Спробуйте ще раз."
        onDelete={() => deleteNetwork(network.id)}
        onArchive={solo ? () => archiveLocation(network.id, solo.kind, solo.item.id) : undefined}
        archiveHint={solo ? (solo.kind === 'stores' ? STORE : WAREHOUSE).archiveHint : undefined}
        onDeleted={() => navigate(networksPath(), { replace: true })}
      />
    </section>
  )
}
