/**
 * ПРОДАВЦІ НА КАСІ (рішення власника 2026-12-01): на одному пристрої продають кілька людей — без пароля, перемикаючи продавця
 * прямо в касі. Кожен робочий стіл належить продавцю (новий стіл — тому, хто зараз вибраний), і чек стола йде від його імені
 * («Продавець» у чеку й звітах). Права на касі (знижки, повернення, без фіскалізації) і касир зміни — того, хто ввійшов у
 * програму: продавець — лише «хто продав». Закрили касу — продавцем знову той, хто ввійшов.
 *
 * Хто може бути продавцем: власник і учасники з правилом «Продавати» в цьому магазині. Працівник чужих правил не бачить —
 * сервер дає йому лише список продавців магазинів, де продає він сам (network.sellers, server/access.js viewNetwork).
 * Файл спільний для сервера й програми (без браузерних залежностей).
 */
import { normalizeRules } from './rules.js'

/** Id тих, хто може продавати в магазині (за повними правилами мережі): власник першим. */
export function storeSellerIds(network, storeId) {
  if (!network || !storeId) return []
  const full = { ...network, stores: network.stores ?? [], warehouses: network.warehouses ?? [] }
  // призупинений власником (staffAccess[id].paused) — не продає: його не вибрати продавцем на касі (сервер не прийме чек від нього)
  const members = (network.memberIds ?? []).filter(
    (id) => id !== network.ownerId && !network.staffAccess?.[id]?.paused && normalizeRules(network.memberPermissions?.[id], full).locations[storeId]?.sell
  )
  return [network.ownerId, ...members].filter(Boolean)
}

/** Чи може userId продавати в магазині (для перевірки продавця чека). */
export const canBeSeller = (network, storeId, userId) => Boolean(userId) && storeSellerIds(network, storeId).includes(userId)

/**
 * Для програми: продавці магазину. Список від сервера (працівник) або з правил мережі (власник, «Працівники»); той, хто
 * ввійшов, — завжди в списку (продає ж він).
 */
export function sellersHere(network, storeId, meId) {
  const given = network?.sellers?.[storeId]
  const ids = Array.isArray(given) ? given : network?.memberPermissions ? storeSellerIds(network, storeId) : []
  return meId && !ids.includes(meId) ? [meId, ...ids] : ids
}
