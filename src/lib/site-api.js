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
    const current = apiOf(network)
    // np — лише змінені поля поверх поточних (кілька змін поспіль не затирають одна одну)
    saved = apiOf({ ...network, api: { ...current, ...patch, ...(patch.np ? { np: { ...current.np, ...patch.np } } : {}) } })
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
/** Пошук міст і відділень Нової пошти (налаштування: звідки відправляєте). */
export const npCities = (networkId, q) => apiFetch(`/api/novaposhta/lookup/cities?networkId=${encodeURIComponent(networkId)}&q=${encodeURIComponent(q)}`, { token: token() })
export const npWarehouses = (networkId, city, q = '') =>
  apiFetch(`/api/novaposhta/lookup/warehouses?networkId=${encodeURIComponent(networkId)}&city=${encodeURIComponent(city)}&q=${encodeURIComponent(q)}`, { token: token() })
/** Створити ТТН замовлення вручну (або ще раз після помилки). */
export const createTtn = (networkId, orderId) => apiFetch('/api/novaposhta/ttn', { token: token(), body: { networkId, orderId } })

/** Адреса API для сайту: https://ebox.org.ua/api/v1 (у браузері — адреса цього сайту). */
export const apiBaseUrl = () => `${API_BASE || (typeof window !== 'undefined' ? window.location.origin : 'https://ebox.org.ua')}/api/v1`
