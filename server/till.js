/**
 * Каса, з якою працює телефон чи сайт: термінал і принтер — її (server/terminals.js, server/till-print.js).
 * Доступ — за роллю: хто продає чи повертає в магазині, той платить на термінал його каси й друкує на її принтері — без кодів
 * і підключення пристроїв (власник 2026-12-16: «просто сотрудники которые есть в этом магазине автоматически получают доступ в
 * зависимости от роли … какой терминал привязан к выбранной кассе и какой принтер выбран»).
 */
import { ApiError } from './auth.js'
import { kasyOf } from '../src/lib/kasy-core.js'
import { normalizeRules } from '../src/lib/rules.js'

/** Людина продає чи повертає в цьому магазині. */
export function canSell(network, userId, storeId) {
  if (network.ownerId === userId) return true
  if (!(network.memberIds ?? []).includes(userId)) return false
  const rules = normalizeRules(network.memberPermissions?.[userId], network).locations[storeId]
  return Boolean(rules?.sell || rules?.refund)
}

/** Вибрана каса магазину; не названа (сторінка, відкрита до оновлення) — з терміналом, інакше перша. */
export function tillOf(network, storeId, kasaId) {
  const kasy = kasyOf(network, storeId)
  const kasa = kasaId ? kasy.find((k) => k.id === kasaId) : (kasy.find((k) => k.terminal) ?? kasy[0])
  if (!kasa) throw new ApiError(404, 'Цієї каси вже немає в магазині. Оновіть сторінку.', { code: 'NO_TILL' })
  return kasa
}
