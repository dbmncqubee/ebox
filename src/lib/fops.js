/**
 * ФОП мережі на сторінці (сервер — server/fops.js, дані — lib/fop-core). Ключ КЕП — у акаунті самої людини (один ФОП на
 * людину). Власник чи людина з правилом «ФОП мережі» надсилає працівнику запит; людина один раз дозволяє (своїм паролем),
 * далі магазини, каси й ліміти налаштовує власник. Відключити може й сама людина.
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { fopIdOf } from '@/lib/fop-core'
import { prroOf } from '@/lib/prro'
import { incomeLimit } from '@/lib/tax-limits'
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
/** Відповідь людини на запит: дозволити (password — її пароль) чи відмовитись. */
export const answerFop = (networkId, fopId, allow, password) => call({ action: 'answer', networkId, fopId, allow, ...(allow ? { password } : {}) })
export const syncFop = (networkId, fopId) => call({ action: 'sync', networkId, fopId })
/** Відключити ФОП; сама людина — своїм паролем. */
export const removeFop = (networkId, fopId, password) => call({ action: 'remove', networkId, fopId, ...(password ? { password } : {}) })

/** Магазини, ГО яких належить цьому ФОП. */
export function storesOfFop(network, fopId) {
  const units = (prroOf(network)?.units ?? []).filter((u) => fopIdOf(u) === fopId && u.storeId)
  return network.stores.filter((s) => units.some((u) => u.storeId === s.id))
}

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

/**
 * Ліміт ФОП з network.fopTax (бачать власник і правило «ФОП мережі»): { group, income, limit, left, share, at } або null.
 * Група — лише з кабінету ДПС (вибору вручну немає з 2026-11-29; старе manualGroup не враховуємо).
 * Ліміт (п. 291.4 ПКУ) — МЗП на 1 січня × 167 / 834 / 1167; загальна система й невідома група — без ліміту.
 */
export function fopLimit(network, fopId, year = new Date().getFullYear()) {
  const t = network?.fopTax?.[fopId]
  if (!t) return null
  const group = t.group ?? null
  // загальна система й невідома група — без ліміту
  const limit = /^[123]$/.test(String(group ?? '')) ? incomeLimit(group, year) : null
  const income = t.year === year && Number.isFinite(t.income) ? t.income : null
  return {
    group,
    income,
    // з чого дохід: чеки (Z-звіти ДПС) і надходження на рахунок (null — банк не підключено)
    checks: t.year === year && Number.isFinite(t.checks) ? t.checks : income,
    bank: t.year === year && Number.isFinite(t.bank) ? t.bank : null,
    bankGaps: t.year === year ? (t.bankGaps ?? 0) : 0,
    limit,
    left: limit != null && income != null ? Math.round((limit - income) * 100) / 100 : null,
    share: limit && income != null ? income / limit : null,
    at: t.year === year ? t.at : null,
  }
}
