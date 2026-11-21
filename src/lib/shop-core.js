/**
 * Інтернет-магазин (API для сайту) — налаштування мережі network.shop, чисті функції без залежностей:
 * їх використовують і вкладка «Інтернет-магазин» (lib/shop.js), і сервер (server/shop.js).
 *
 * network.shop = {
 *   enabled:   сайт бачить товари (вимкнено — усі ключі отримують 403),
 *   stockFrom: 'all' — сума всіх точок мережі (нові точки — автоматично) | id магазину / складу — лише його залишок
 *              (рішення власника 2026-11-21); окремий магазин — завжди лише він,
 *   price:     'uah' — ціна продажу в гривнях за курсом мережі (із заокругленням) | 'currency' — у валюті товару,
 *   show:      'all' | 'instock' (лише з залишком > 0) | 'groups' (лише вибрані групи товарів),
 *   groups:    [id груп] для show = 'groups',
 *   orderStore: 'auto' — замовлення з сайту виконує магазин, де найбільше товару | id магазину (етап 3, lib/orders-core.js),
 * }
 */
export const SHOP_PRICE = ['uah', 'currency']
export const SHOP_SHOW = ['all', 'instock', 'groups']

/** Точки мережі (магазини й склади). */
export const placesOf = (network) => [...(network?.stores ?? []), ...(network?.warehouses ?? [])]

/** Окремий магазин / склад (без мережі): одна точка. */
const soloPlace = (network) => {
  const places = placesOf(network)
  return places.length === 1 ? places[0] : null
}

export function shopOf(network) {
  const raw = network?.shop ?? {}
  const places = placesOf(network)
  const solo = soloPlace(network)
  let stockFrom = raw.stockFrom === 'all' || places.some((p) => p.id === raw.stockFrom) ? raw.stockFrom : 'all'
  if (solo) stockFrom = solo.id
  const stores = network?.stores ?? []
  return {
    enabled: raw.enabled === true,
    stockFrom,
    price: SHOP_PRICE.includes(raw.price) ? raw.price : 'uah',
    show: SHOP_SHOW.includes(raw.show) ? raw.show : 'all',
    groups: Array.isArray(raw.groups) ? raw.groups.filter((g) => typeof g === 'string').slice(0, 500) : [],
    orderStore: stores.some((st) => st.id === raw.orderStore) ? raw.orderStore : 'auto',
  }
}

/** Id точок, залишок яких бачить сайт. */
export function stockPlaceIds(network, shop = shopOf(network)) {
  return shop.stockFrom === 'all' ? placesOf(network).map((p) => p.id) : [shop.stockFrom]
}

/** Права ключа: лише каталог або ще й замовлення з бонусами (POST /api/v1/orders, GET /api/v1/bonus). */
export const KEY_RIGHTS = { catalog: 'Лише каталог', 'catalog+orders': 'Каталог, замовлення й бонуси' }
