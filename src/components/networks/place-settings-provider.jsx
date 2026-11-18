import { createContext, useCallback, useContext, useEffect, useState } from 'react'

import { NetworkSettingsDialog } from '@/components/networks/network-settings-dialog'
import { useNetworks } from '@/hooks/use-networks'

const PlaceSettingsContext = createContext(() => {})

/**
 * Одне вікно налаштувань мережі / магазину на всю програму: відкрити з будь-якого місця на потрібній вкладці —
 * usePlaceSettings()(networkId, 'cash'). Так «Підключити касу», кроки «Почнімо» й кнопка на сторінці магазину
 * ведуть одразу туди, де це налаштовується.
 */
export function PlaceSettingsProvider({ children }) {
  const networks = useNetworks()
  const [state, setState] = useState(null) // { networkId, tab }
  const open = useCallback((networkId, tab) => setState({ networkId, tab: tab ?? undefined }), [])
  // відкрити звідусіль, навіть поза провайдером (вікно «Налаштування» акаунта — вище в дереві)
  useEffect(() => {
    opener = open
    return () => {
      if (opener === open) opener = null
    }
  }, [open])
  const network = state ? networks.find((n) => n.id === state.networkId) : null
  return (
    <PlaceSettingsContext.Provider value={open}>
      {children}
      <NetworkSettingsDialog
        network={network}
        tab={state?.tab}
        open={Boolean(network)}
        onOpenChange={(value) => !value && setState(null)}
      />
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
export function usePlaceSettings() {
  return useContext(PlaceSettingsContext)
}
