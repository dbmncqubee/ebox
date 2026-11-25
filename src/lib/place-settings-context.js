import { createContext, useContext } from 'react'

import { canEditLocationIn, canNetwork, soloOf } from '@/lib/networks'

/** Правила мережі, з якими людина бачить її налаштування (кожне — своя вкладка). Люди — на сторінці «Працівники». */
export const NETWORK_SETTINGS_RULES = ['cash', 'currencies', 'bonuses', 'print', 'productGroups']

/** Відкрити налаштування мережі (точка без мережі — її єдине вікно): (networkId, tab). Провайдер — PlaceSettingsProvider. */
export const PlaceSettingsContext = createContext(() => {})
/** Відкрити налаштування магазину / складу: (networkId, kind, itemId, tab). */
export const PointSettingsContext = createContext(() => {})

export const usePlaceSettings = () => useContext(PlaceSettingsContext)
export const usePointSettings = () => useContext(PointSettingsContext)

/** Чи бачить людина налаштування мережі: власник або хоч одне правило мережі, що має свою вкладку. */
export function canOpenNetworkSettings(network) {
  return Boolean(network?.access?.isOwner || NETWORK_SETTINGS_RULES.some((rule) => canNetwork(network, rule)))
}

/**
 * Чи є шестерня / кнопка налаштувань у місця: мережа — canOpenNetworkSettings; точка мережі — її правила
 * («Змінювати…», «Видаляти…», у магазину й «Каси»); точка без мережі — будь-що з цього (одне вікно на все).
 */
export function canOpenPlaceSettings(network, kind, itemId) {
  if (!kind) return canOpenNetworkSettings(network)
  if (soloOf(network)) return canOpenNetworkSettings(network) || canEditLocationIn(network, kind, itemId)
  return canEditLocationIn(network, kind, itemId)
}

/** Відкрити налаштування місця: мережа (kind немає) чи точка; точка без мережі — вікно мережі. */
export function openSettingsOf(openPlace, openPoint, network, kind, itemId, tab) {
  if (!kind || soloOf(network)) return openPlace(network.id, tab)
  return openPoint(network.id, kind, itemId, tab)
}
