/**
 * «Сайт і API» у програмі: налаштування network.api (src/lib/api-core.js) і ключі (server/shop-api.js).
 */
import { apiFetch, API_BASE } from '@/lib/api'
import { apiOf } from '@/lib/api-core'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { updateNetworkWithRule } from '@/lib/networks'

const token = () => {
  const user = getCurrentUser()
  return user ? getAccountToken(user.id) : null
}

/** Змінити налаштування API мережі (зберігається одразу, як усі налаштування). */
export async function saveApiSettings(networkId, patch) {
  let saved = null
  await updateNetworkWithRule(networkId, 'api', (network) => {
    saved = apiOf({ ...network, api: { ...apiOf(network), ...patch } })
    return { ...network, api: saved }
  })
  return saved
}

export const listApiKeys = (networkId) => apiFetch(`/api/site-keys?networkId=${encodeURIComponent(networkId)}`, { token: token() })
export const createApiKey = (networkId, name) => apiFetch('/api/site-keys', { token: token(), body: { networkId, name } })
export const revokeApiKey = (networkId, id) => apiFetch('/api/site-keys/revoke', { token: token(), body: { networkId, id } })

/** Ключ Нової пошти мережі (server/novaposhta.js): { connected, hint, checkedAt, storage }. */
export const npKeyInfo = (networkId) => apiFetch(`/api/novaposhta/key?networkId=${encodeURIComponent(networkId)}`, { token: token() })
export const npSaveKey = (networkId, key) => apiFetch('/api/novaposhta/key', { token: token(), body: { networkId, key } })
export const npDeleteKey = (networkId) => apiFetch('/api/novaposhta/key/delete', { token: token(), body: { networkId } })

/** Адреса API для сайту: https://ebox.org.ua/api/v1 (у браузері — адреса цього сайту). */
export const apiBaseUrl = () => `${API_BASE || (typeof window !== 'undefined' ? window.location.origin : 'https://ebox.org.ua')}/api/v1`
