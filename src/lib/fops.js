/**
 * ФОП мережі на сторінці (сервер — server/fops.js, дані — lib/fop-core). Власник підключає людину зі своєї мережі
 * з ключем КЕП і сам налаштовує її магазини, каси й права; людина один раз дає згоду.
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { minWageOf } from '@/lib/declaration'
import { fopsOf } from '@/lib/fop-core'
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

/* ---------- доходи й ліміт ФОП (server/fops.js tax / group) ---------- */

export const LIMIT_WARN = 0.8
export const GROUP_LABELS = { 1: '1 група', 2: '2 група', 3: '3 група', general: 'Загальна система' }
const LIMIT_MZP = { 1: 167, 2: 834, 3: 1167 }

/**
 * Дохід ФОП з 1 січня (Z-звіти ДПС усіх його ПРРО) і група з кабінету — сервер читає ключем самого ФОП частинами:
 * питаємо, доки done. onProgress({ shifts, read }). → { total, zreps, open, registrars, tax, cardError }
 */
export async function loadFopTax(networkId, fopId, { year, refresh = false, onProgress } = {}) {
  const token = getAccountToken(getCurrentUser()?.id)
  let again = refresh
  for (let i = 0; i < 40; i++) {
    const reply = await apiFetch('/api/fops', { token, body: { action: 'tax', networkId, fopId, year, refresh: again } })
    again = false
    onProgress?.(reply.progress)
    if (reply.done) {
      syncNow().catch(() => {})
      return reply
    }
  }
  throw new Error('ДПС віддає Z-звіти надто довго — спробуйте ще раз пізніше')
}

/** Група вручну: '1' | '2' | '3' | 'general'; null — як у кабінеті ДПС. */
export const setFopGroup = (networkId, fopId, group) => call({ action: 'group', networkId, fopId, group })

/**
 * Ліміт ФОП з network.fopTax (бачить лише власник): { group, manual, income, limit, mzp, left, share, at } або null.
 * Ліміт (п. 291.4 ПКУ) — МЗП на 1 січня × 167 / 834 / 1167; загальна система й невідома група — без ліміту.
 */
export function fopLimit(network, fopId, year = new Date().getFullYear()) {
  const t = network?.fopTax?.[fopId]
  if (!t) return null
  const group = t.manualGroup ?? t.group ?? null
  const mzp = LIMIT_MZP[group] ?? null
  const limit = mzp ? Math.round(minWageOf(year) * mzp * 100) / 100 : null
  const income = t.year === year && Number.isFinite(t.income) ? t.income : null
  return {
    group,
    manual: t.manualGroup != null,
    income,
    limit,
    mzp,
    left: limit != null && income != null ? Math.round((limit - income) * 100) / 100 : null,
    share: limit && income != null ? income / limit : null,
    at: t.year === year ? t.at : null,
  }
}

/** ФОП мереж власника, що дійшли до 80 % ліміту: [{ network, fop, limit }] (найближчі до ліміту — першими). */
export function fopsNearLimit(networks, userId = getCurrentUser()?.id) {
  return networks
    .filter((n) => n.ownerId === userId && n.fopTax)
    .flatMap((network) => fopsOf(network).map((fop) => ({ network, fop, limit: fopLimit(network, fop.id) })))
    .filter((x) => x.limit?.share != null && x.limit.share >= LIMIT_WARN)
    .sort((a, b) => b.limit.share - a.limit.share)
}
