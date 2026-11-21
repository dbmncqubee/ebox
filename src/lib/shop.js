/**
 * Інтернет-магазин у програмі: налаштування network.shop (src/lib/shop-core.js) і ключі API (server/shop.js).
 * Зберігається одразу, як «Заокруглення» й «Знижки» (правило мережі «Інтернет-магазин»).
 */
import { API_BASE, apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { updateNetworkWithRule } from '@/lib/networks'
import { shopOf } from '@/lib/shop-core'

export { KEY_RIGHTS, placesOf, shopOf, stockPlaceIds } from '@/lib/shop-core'

/** Адреса публічного API для сайту. */
export const shopApiBase = () => `${API_BASE || window.location.origin}/api/v1`

export async function saveShop(networkId, patch) {
  await updateNetworkWithRule(networkId, 'shop', (network) => ({ ...network, shop: { ...shopOf(network), ...patch } }))
}

const token = () => getAccountToken(getCurrentUser()?.id)

export async function listShopKeys(networkId) {
  const { keys } = await apiFetch(`/api/shop/keys?networkId=${encodeURIComponent(networkId)}`, { token: token() })
  return keys
}

/** → { key (повний — показати один раз), item } */
export function createShopKey(networkId, name, rights) {
  return apiFetch('/api/shop/keys', { token: token(), body: { networkId, name, rights } })
}

/** Змінити права ключа ('catalog' | 'catalog+orders') → { item }. */
export function setShopKeyRights(networkId, id, rights) {
  return apiFetch('/api/shop/keys/rights', { token: token(), body: { networkId, id, rights } })
}

export function revokeShopKey(networkId, id) {
  return apiFetch('/api/shop/keys/revoke', { token: token(), body: { networkId, id } })
}
