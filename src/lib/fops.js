/**
 * ФОП мережі на сторінці (сервер — server/fops.js, дані — lib/fop-core). Власник підключає людину зі своєї мережі
 * з ключем КЕП і сам налаштовує її магазини, каси й права; людина один раз дає згоду.
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { syncNow } from '@/lib/sync'

const call = async (body) => {
  const user = getCurrentUser()
  const result = await apiFetch('/api/fops', { token: user ? getAccountToken(user.id) : null, body })
  // мережу змінив сервер — забрати її одразу
  await syncNow().catch(() => {})
  return result
}

/** Люди мережі для «Додати ФОП»: [{ userId, hasKey, name, taxId }]. */
export const fopCandidates = (networkId) => apiFetch('/api/fops', { token: getAccountToken(getCurrentUser()?.id), body: { action: 'people', networkId } }).then((r) => r.people)

export const addFop = (networkId, userId) => call({ action: 'add', networkId, userId })
export const answerFop = (networkId, fopId, allow) => call({ action: 'answer', networkId, fopId, allow })
export const syncFop = (networkId, fopId) => call({ action: 'sync', networkId, fopId })
export const removeFop = (networkId, fopId) => call({ action: 'remove', networkId, fopId })

/** Запити «підключити ваш ФОП», на які ця людина ще не відповіла: [{ network, fop }]. */
export function pendingFopRequests(networks, userId = getCurrentUser()?.id) {
  if (!userId) return []
  return networks.flatMap((network) => (network.fops ?? []).filter((f) => f.userId === userId && !f.consentAt).map((fop) => ({ network, fop })))
}

/** Мережі, де ця людина — ФОП зі згодою: [{ network, fop }]. */
export function myFops(networks, userId = getCurrentUser()?.id) {
  if (!userId) return []
  return networks.flatMap((network) => (network.fops ?? []).filter((f) => f.userId === userId && f.consentAt).map((fop) => ({ network, fop })))
}
