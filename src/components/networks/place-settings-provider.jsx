import { lazy, Suspense, useCallback, useEffect, useState } from 'react'

// вікна налаштувань (каси, команда, друк…) — великі: вантажимо, коли людина вперше відкрила налаштування (швидший старт)
const NetworkSettingsDialog = lazy(() => import('@/components/networks/network-settings-dialog').then((m) => ({ default: m.NetworkSettingsDialog })))
const StoreSettingsDialog = lazy(() => import('@/components/networks/location-dialogs').then((m) => ({ default: m.StoreSettingsDialog })))
const WarehouseSettingsDialog = lazy(() => import('@/components/networks/location-dialogs').then((m) => ({ default: m.WarehouseSettingsDialog })))
import { useNetworks } from '@/hooks/use-networks'
import { soloOf } from '@/lib/networks'
import { PlaceSettingsContext, PointSettingsContext } from '@/lib/place-settings-context'

/**
 * Одне вікно налаштувань на всю програму — мережі, магазину чи складу: відкрити з будь-якого місця на потрібній вкладці.
 *   usePlaceSettings()(networkId, 'cash')                 — мережа (точка без мережі — її єдине вікно);
 *   usePointSettings()(networkId, 'stores', storeId, tab) — магазин / склад мережі (точка без мережі — те саме єдине вікно).
 * Так шестерня в лівій панелі, кнопки на сторінках, «Підключити касу» й кроки «Почнімо» ведуть одразу туди, де це
 * налаштовується, а вікна переходять одне в одне (магазин → «Мережа «…»», мережа → її точки). Хуки — lib/place-settings-context.
 */
export function PlaceSettingsProvider({ children }) {
  const networks = useNetworks()
  const [state, setState] = useState(null) // { networkId, kind?, itemId?, tab? }
  const open = useCallback((networkId, tab) => setState({ networkId, tab: tab ?? undefined }), [])
  const openPoint = useCallback((networkId, kind, itemId, tab) => setState({ networkId, kind, itemId, tab: tab ?? undefined }), [])
  // відкрити звідусіль, навіть поза провайдером (вікно «Налаштування» акаунта — вище в дереві)
  useEffect(() => {
    opener = open
    return () => {
      if (opener === open) opener = null
    }
  }, [open])
  const network = state ? networks.find((n) => n.id === state.networkId) : null
  // поки вікно закривається (анімація), воно ще малює останнє — мережа потрібна й тоді
  const [lastNetwork, setLastNetwork] = useState(null)
  if (network && network !== lastNetwork) setLastNetwork(network)
  const shownNetwork = network ?? lastNetwork
  // точка мережі — її власне вікно; точка без мережі — вікно «мережі» (там і точка, і спільне)
  const item = network && state.itemId && !soloOf(network) ? network[state.kind]?.find((x) => x.id === state.itemId) : null
  const pointKind = item ? state.kind : null
  const close = (value) => !value && setState(null)
  // поки налаштування жодного разу не відкривали — вікон (і їхнього коду) немає взагалі
  const [used, setUsed] = useState(false)
  if (state && !used) setUsed(true)
  return (
    <PlaceSettingsContext.Provider value={open}>
      <PointSettingsContext.Provider value={openPoint}>
        {children}
        {used && (
        <Suspense fallback={null}>
        <NetworkSettingsDialog network={network} tab={state?.tab} open={Boolean(network && (!state.itemId || soloOf(network)))} onOpenChange={close} />
        <StoreSettingsDialog network={shownNetwork} item={pointKind === 'stores' ? item : undefined} tab={state?.tab} open={pointKind === 'stores'} onOpenChange={close} />
        <WarehouseSettingsDialog network={shownNetwork} item={pointKind === 'warehouses' ? item : undefined} tab={state?.tab} open={pointKind === 'warehouses'} onOpenChange={close} />
        </Suspense>
        )}
      </PointSettingsContext.Provider>
    </PlaceSettingsContext.Provider>
  )
}

let opener = null

/** Відкрити налаштування мережі / магазину без хука: openPlaceSettings(networkId, 'cash'). */
// eslint-disable-next-line react-refresh/only-export-components
export function openPlaceSettings(networkId, tab) {
  opener?.(networkId, tab)
}

// eslint-disable-next-line react-refresh/only-export-components
export { usePlaceSettings, usePointSettings } from '@/lib/place-settings-context'
