/**
 * ФОП мережі (рішення власника 2026-11-29): власник мережі підключає до неї ФОП іншої людини зі своєї мережі
 * (напр. сестри — щоб не перевищувати ліміти) і сам ним керує: магазини, каси, права, ліміти. Від людини-ФОП —
 * ключ КЕП у її акаунті й одна згода «Дозволити»: після неї сервер підписує її ключем запити до ДПС (каси й касири)
 * і чеки «від імені ФОП» у її магазинах. Дані — network.fops (лише тут) і ГО/касири з fopId у network.prro (lib/fop-core).
 *
 * POST /api/fops { action, networkId, … }:
 *   add { userId }            — власник: людина мережі з ключем КЕП стає ФОП мережі (чекає згоди);
 *   answer { fopId, allow }   — сама людина: дозволити (одразу бере каси з ДПС) чи відмовитись;
 *   sync { fopId }            — власник: оновити каси й касирів ФОП з ДПС його ключем;
 *   remove { fopId }          — власник чи сама людина: відключити ФОП; її магазини → «Каса без ПРРО».
 */
import { randomUUID } from 'node:crypto'

import { mapOperators, mapTaxObjects } from '../src/lib/dps-core.js'
import { fopIdOf, mergeFopSync, stripFop } from '../src/lib/fop-core.js'
import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { materialFromStored } from './fiscal/signer.js'
import { loadKepForSigning } from './kep.js'
import { command } from './prro-income.js'
import { writeServerRecords } from './sync.js'

const save = (network, userId) => writeServerRecords([{ collection: 'networks', id: network.id, data: network }], userId)
const fopsIn = (network) => (Array.isArray(network.fops) ? network.fops : [])

/** «ШЕВЧУК ІРИНА ОЛЕГІВНА» → «ФОП Шевчук Ірина Олегівна». */
function fopName(info) {
  if (info?.organization && !/^фізична особа/i.test(info.organization)) return info.organization
  const cap = (w) => w.charAt(0).toLocaleUpperCase('uk') + w.slice(1).toLocaleLowerCase('uk')
  const full = String(info?.owner ?? '').trim().split(/\s+/).filter(Boolean).map(cap).join(' ')
  return full ? `ФОП ${full}` : 'ФОП'
}

async function keyInfo(userId) {
  const { rows } = await pool.query('SELECT info FROM kep_keys WHERE user_id = $1', [userId])
  return rows[0]?.info ?? null
}

function findFop(network, fopId) {
  const fop = fopsIn(network).find((f) => f.id === fopId)
  if (!fop) throw new ApiError(404, 'ФОП не знайдено в мережі', { code: 'NOT_FOUND' })
  return fop
}

const ownerOnly = (network, user) => {
  if (network.ownerId !== user.id) throw new ApiError(403, 'ФОП мережі налаштовує лише власник', { code: 'FORBIDDEN' })
}

/** Каси й касири ФОП з ДПС, запити підписані його ключем на сервері → оновлена мережа. */
async function pullFromDps(network, fop) {
  const kep = await loadKepForSigning(fop.userId)
  if (!kep) throw new ApiError(409, `${fop.name}: ключ КЕП не завантажено в EBox`, { code: 'NO_KEP' })
  const tin = String(kep.info?.taxId ?? '').trim()
  if (!/^\d{8,10}$/.test(tin)) throw new ApiError(409, `${fop.name}: у ключі КЕП немає РНОКПП`, { code: 'NO_TIN' })
  const material = materialFromStored(kep.material)
  // ДПС не приймає паралельних запитів одним ключем — одна черга на РНОКПП (як server/prro-income)
  const cmd = (body) => command(material, kep.info?.issuer, body, { lane: tin })
  const objects = mapTaxObjects(await cmd({ Command: 'Objects' }))
  const operators = mapOperators(await cmd({ Command: 'Operators' }))
  // реквізити для чека: якщо ДПС не дала назву чи РНОКПП ГО — беремо з ФОП (а не з ФОП власника)
  const units = objects.map((u) => ({ ...u, orgName: u.orgName ?? fop.name, tin: u.tin ?? fop.taxId }))
  const now = new Date().toISOString()
  return {
    ...network,
    prro: mergeFopSync(network.prro, fop.id, { units, cashiers: operators }, network.stores ?? [], { now }),
    fops: fopsIn(network).map((f) => (f.id === fop.id ? { ...f, syncedAt: now } : f)),
  }
}

/** Відкриті зміни на касах ФОП: назви кас (відключати ФОП з відкритою зміною не можна — спершу Z-звіт). */
async function openShiftsOf(network, fopId) {
  const registrars = (network.prro?.units ?? []).filter((u) => fopIdOf(u) === fopId).flatMap((u) => u.registrars)
  if (!registrars.length) return []
  const { rows } = await pool.query("SELECT id, data FROM records WHERE collection = 'shifts' AND id = ANY($1) AND NOT deleted", [registrars.map((r) => r.id)])
  return rows.filter((r) => r.data && !r.data.closedAt).map((r) => registrars.find((x) => x.id === r.id)?.name ?? r.id)
}

async function add(user, network, body) {
  ownerOnly(network, user)
  const userId = String(body?.userId ?? '')
  if (userId === network.ownerId) throw new ApiError(400, 'Ваш ФОП уже в мережі — його каси на сторінці «Каси й термінали»', { code: 'OWNER' })
  if (!(network.memberIds ?? []).includes(userId)) throw new ApiError(400, 'Спершу додайте людину в «Працівники»', { code: 'NOT_MEMBER' })
  if (fopsIn(network).some((f) => f.userId === userId)) throw new ApiError(409, 'Цей ФОП уже в мережі', { code: 'EXISTS' })
  const info = await keyInfo(userId)
  if (!info) throw new ApiError(409, 'Людина ще не завантажила ключ КЕП у своєму акаунті', { code: 'NO_KEP' })
  const taxId = String(info.taxId ?? '').trim()
  if (!taxId) throw new ApiError(409, 'У ключі КЕП людини немає РНОКПП — потрібен ключ разом із сертифікатом', { code: 'NO_TIN' })
  const ownerTin = network.prro?.subject?.taxId
  if ((ownerTin && String(ownerTin) === taxId) || fopsIn(network).some((f) => String(f.taxId) === taxId)) {
    throw new ApiError(409, 'ФОП з цим РНОКПП уже в мережі', { code: 'EXISTS' })
  }
  const fop = { id: `fop-${randomUUID().slice(0, 8)}`, userId, name: fopName(info), taxId, addedAt: new Date().toISOString(), consentAt: null, syncedAt: null }
  await save({ ...network, fops: [...fopsIn(network), fop] }, user.id)
  return { fop }
}

async function answer(user, network, body) {
  const fop = findFop(network, String(body?.fopId ?? ''))
  if (fop.userId !== user.id) throw new ApiError(403, 'Відповісти може лише сама людина-ФОП', { code: 'FORBIDDEN' })
  if (!body?.allow) {
    await save({ ...network, fops: fopsIn(network).filter((f) => f.id !== fop.id) }, user.id)
    return { fop: null }
  }
  const agreed = { ...network, fops: fopsIn(network).map((f) => (f.id === fop.id ? { ...f, consentAt: f.consentAt ?? new Date().toISOString() } : f)) }
  // одразу каси з ДПС; ДПС не відповіла — згода все одно збережена, власник натисне «Оновити з ДПС»
  let next = agreed
  let warning = null
  try {
    next = await pullFromDps(agreed, { ...fop, consentAt: true })
  } catch (error) {
    warning = error?.message ?? 'Не вдалося отримати каси з ДПС'
  }
  await save(next, user.id)
  return { fop: fopsIn(next).find((f) => f.id === fop.id), warning }
}

async function sync(user, network, body) {
  ownerOnly(network, user)
  const fop = findFop(network, String(body?.fopId ?? ''))
  if (!fop.consentAt) throw new ApiError(409, `${fop.name} ще не дав(ла) згоду в EBox`, { code: 'NO_CONSENT' })
  const next = await pullFromDps(network, fop)
  await save(next, user.id)
  return { fop: fopsIn(next).find((f) => f.id === fop.id) }
}

async function remove(user, network, body) {
  const fop = findFop(network, String(body?.fopId ?? ''))
  if (network.ownerId !== user.id && fop.userId !== user.id) throw new ApiError(403, 'ФОП мережі налаштовує лише власник', { code: 'FORBIDDEN' })
  const open = await openShiftsOf(network, fop.id)
  if (open.length) throw new ApiError(409, `Спершу закрийте зміну (Z-звіт): ${open.join(', ')}`, { code: 'OPEN_SHIFT' })
  await save({ ...network, prro: stripFop(network.prro, fop.id), fops: fopsIn(network).filter((f) => f.id !== fop.id) }, user.id)
  return { ok: true }
}

/** Люди мережі для «Додати ФОП»: чи є ключ КЕП, ім’я й РНОКПП з нього (лише власнику). */
async function people(user, network) {
  ownerOnly(network, user)
  const ids = (network.memberIds ?? []).filter((id) => !fopsIn(network).some((f) => f.userId === id))
  if (!ids.length) return { people: [] }
  const { rows } = await pool.query('SELECT user_id, info FROM kep_keys WHERE user_id = ANY($1)', [ids])
  const keys = new Map(rows.map((r) => [r.user_id, r.info ?? {}]))
  return { people: ids.map((userId) => ({ userId, hasKey: keys.has(userId), name: keys.has(userId) ? fopName(keys.get(userId)) : null, taxId: keys.get(userId)?.taxId ?? null })) }
}

export async function fops({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  switch (body?.action) {
    case 'people':
      return people(user, network)
    case 'add':
      return add(user, network, body)
    case 'answer':
      return answer(user, network, body)
    case 'sync':
      return sync(user, network, body)
    case 'remove':
      return remove(user, network, body)
    default:
      throw new ApiError(400, 'Невідома дія', { code: 'BAD_ACTION' })
  }
}

/**
 * Людина видалила свій ключ КЕП — її ГО й касири зникають з усіх мереж, де вона ФОП (магазини → «Каса без ПРРО»);
 * сам запис ФОП лишається (новий ключ → власник «Оновити з ДПС»). Для ФОП власника — lib/prro forgetPrroOfOwner.
 */
export async function forgetFopsOf(userId) {
  const { rows } = await pool.query("SELECT data FROM records WHERE collection = 'networks' AND NOT deleted AND data->'fops' @> $1::jsonb", [JSON.stringify([{ userId }])])
  for (const { data: network } of rows) {
    let prro = network.prro
    for (const fop of fopsIn(network).filter((f) => f.userId === userId)) prro = stripFop(prro, fop.id)
    await save({ ...network, prro, fops: fopsIn(network).map((f) => (f.userId === userId ? { ...f, syncedAt: null } : f)) }, userId)
  }
}
