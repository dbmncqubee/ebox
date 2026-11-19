import { useCallback, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'

import { useNetworks } from '@/hooks/use-networks'
import { soloOf } from '@/lib/networks'
import { PlaceSettingsContext, PointSettingsContext } from '@/lib/place-settings-context'
import { locationSettingsPath, networkSettingsPath } from '@/lib/routes'

/**
 * Відкрити налаштування мережі / точки з будь-якого місця на потрібному пункті — це СТОРІНКИ (pages/settings-page.jsx,
 * дизайн 2026-11-19), не вікна:
 *   usePlaceSettings()(networkId, 'cash')                 — мережа (точка без мережі — її сторінка налаштувань);
 *   usePointSettings()(networkId, 'stores', storeId, tab) — магазин / склад.
 * «Підключити касу», кроки «Почнімо», кнопки на сторінках ведуть одразу туди, де це налаштовується.
 */
export function PlaceSettingsProvider({ children }) {
  const networks = useNetworks()
  const navigate = useNavigate()
  const toPoint = useCallback(
    (network, kind, itemId, tab) => navigate(locationSettingsPath(network.id, kind, itemId, tab)),
    [navigate]
  )
  const open = useCallback(
    (networkId, tab) => {
      const network = networks.find((n) => n.id === networkId)
      if (!network) return
      const solo = soloOf(network)
      if (solo) return toPoint(network, solo.kind, solo.item.id, tab)
      navigate(networkSettingsPath(network.id, tab))
    },
    [networks, navigate, toPoint]
  )
  const openPoint = useCallback(
    (networkId, kind, itemId, tab) => {
      const network = networks.find((n) => n.id === networkId)
      if (network) toPoint(network, kind, itemId, tab)
    },
    [networks, toPoint]
  )
  // відкрити звідусіль, навіть поза провайдером
  useEffect(() => {
    opener = open
    return () => {
      if (opener === open) opener = null
    }
  }, [open])
  return (
    <PlaceSettingsContext.Provider value={open}>
      <PointSettingsContext.Provider value={openPoint}>{children}</PointSettingsContext.Provider>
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
