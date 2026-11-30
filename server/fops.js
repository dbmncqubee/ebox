/**
 * ФОП мережі (рішення власника 2026-11-29). Ключ КЕП належить ЛЮДИНІ (її акаунт), не мережі: одна людина — один ФОП.
 * Власник або людина з правилом «ФОП мережі» надсилає працівнику мережі запит «підключити ваш ФОП»; лише після «Дозволити»
 * (паролем людини) його ФОП з’являється в налаштуваннях магазинів. Підключення ФОП НЕ дає людині жодних прав — її правила
 * в мережі лишаються, як були. Відключають власник, людина з правилом чи сама людина (паролем); звільнили чи вийшла з
 * мережі — ФОП відключається (members.js detachMemberFop). Після згоди сервер підписує її ключем запити до ДПС (каси,
 * касири, дохід і група) і чеки «від імені ФОП» у її магазинах. Дані — network.fops (лише тут) і ГО/касири з fopId у
 * network.prro (lib/fop-core).
 *
 * POST /api/fops { action, networkId, … }:
 *   add { userId }            — керує ФОП: працівник мережі з ключем КЕП стає ФОП мережі (чекає згоди);
 *   answer { fopId, allow, password } — сама людина: дозволити (одразу бере каси з ДПС) чи відмовитись;
 *   sync { fopId }            — керує ФОП: оновити каси й касирів ФОП з ДПС його ключем;
 *   remove { fopId, password? } — керує ФОП чи сама людина (паролем): відключити; її магазини → «Каса без ПРРО»;
 *   tax { fopId, year, refresh } — керує ФОП: дохід з 1 січня за Z-звітами ДПС (усі ПРРО цього РНОКПП) і група з кабінету
 *                               ДПС — ключем самого ФОП; поки ДПС читається частинами — done: false, питати ще; підсумок —
 *                               network.fopTax[fopId] (лише сервер; бачать ті, хто керує ФОП). Група — лише з кабінету ДПС
 *                               (вибір вручну прибрано, рішення власника 2026-11-29).
 * «Керує ФОП» — власник або правило мережі «ФОП мережі» (fops). fopId 'owner' (OWNER_FOP) — ФОП власника, його ключем.
 */
import { randomUUID } from 'node:crypto'

import { mapOperators, mapTaxObjects } from '../src/lib/dps-core.js'
import { fopIdOf, fopSignerId, mergeFopSync, OWNER_FOP, stripFop } from '../src/lib/fop-core.js'
import { normalizeRules } from '../src/lib/rules.js'
import { ApiError, confirmPassword } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { materialFromStored } from './fiscal/signer.js'
import { loadKepForSigning } from './kep.js'
import { command, incomeOfKey } from './prro-income.js'
import { incomeOf as bankIncomeOf } from './bank.js'
import { payerCardOfKey } from './payer-card.js'
import { writeServerRecords } from './sync.js'

const save = (network, userId) => writeServerRecords([{ collection: 'networks', id: network.id, data: network }], userId)
const lanes = new Map()
/**
 * Зміна мережі по черзі (на цьому сервері): fn(свіжа мережа з бази) → нова мережа (пишемо) або null (нічого). Повільне
 * (запити до ДПС) — ДО update, тут лише злиття: два запити разом (напр. дохід двох ФОП) не затирають одне одного.
 */
function update(networkId, userId, fn) {
  const run = (lanes.get(networkId) ?? Promise.resolve())
    .catch(() => {})
    .then(async () => {
      const next = await fn(await loadNetwork(networkId))
      if (next) await save(next, userId)
      return next
    })
  const tail = run.catch(() => {})
  lanes.set(networkId, tail)
  tail.then(() => lanes.get(networkId) === tail && lanes.delete(networkId))
  return run
}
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

/** Керує ФОП мережі: власник або працівник із правилом «ФОП мережі». */
const canManage = (network, user) =>
  network.ownerId === user.id || ((network.memberIds ?? []).includes(user.id) && Boolean(normalizeRules(network.memberPermissions?.[user.id], network).network.fops))
const ownerOnly = (network, user) => {
  if (!canManage(network, user)) throw new ApiError(403, 'ФОП мережі налаштовують власник і ті, кому він дав правило «ФОП мережі»', { code: 'FORBIDDEN' })
}

/** Каси й касири ФОП з ДПС, запити підписані його ключем на сервері → { units, cashiers }. */
async function dpsOf(fop) {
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
  return { units, cashiers: operators }
}

/** Мережа з касами ФОП з ДПС (dpsOf); ФОП тим часом відключили — null. */
function withDps(network, fopId, fresh) {
  if (!fopsIn(network).some((f) => f.id === fopId)) return null
  const now = new Date().toISOString()
  return {
    ...network,
    prro: mergeFopSync(network.prro, fopId, fresh, network.stores ?? [], { now }),
    fops: fopsIn(network).map((f) => (f.id === fopId ? { ...f, syncedAt: now } : f)),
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
  if (userId === network.ownerId) throw new ApiError(400, 'ФОП власника вже в мережі — його каси на сторінці «Каси й термінали»', { code: 'OWNER' })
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
  await update(network.id, user.id, (n) => {
    if (fopsIn(n).some((f) => f.userId === userId)) throw new ApiError(409, 'Цей ФОП уже в мережі', { code: 'EXISTS' })
    return { ...n, fops: [...fopsIn(n), fop] }
  })
  return { fop }
}

async function answer(user, network, body) {
  const fop = findFop(network, String(body?.fopId ?? ''))
  if (fop.userId !== user.id) throw new ApiError(403, 'Відповісти може лише сама людина-ФОП', { code: 'FORBIDDEN' })
  // дозвіл підписувати своїм ключем — лише паролем (на спільному комп’ютері профіль могли відкрити ПІН-кодом)
  if (body?.allow) await confirmPassword(user, body?.password)
  if (!body?.allow) {
    await update(network.id, user.id, (n) => ({ ...n, fops: fopsIn(n).filter((f) => f.id !== fop.id) }))
    return { fop: null }
  }
  let next = await update(network.id, user.id, (n) =>
    fopsIn(n).some((f) => f.id === fop.id) ? { ...n, fops: fopsIn(n).map((f) => (f.id === fop.id ? { ...f, consentAt: f.consentAt ?? new Date().toISOString() } : f)) } : null
  )
  if (!next) throw new ApiError(404, 'ФОП не знайдено в мережі', { code: 'NOT_FOUND' })
  // одразу каси з ДПС; ДПС не відповіла — згода все одно збережена, власник натисне «Оновити з ДПС»
  let warning = null
  try {
    const fresh = await dpsOf(fop)
    next = (await update(network.id, user.id, (n) => withDps(n, fop.id, fresh))) ?? next
  } catch (error) {
    warning = error?.message ?? 'Не вдалося отримати каси з ДПС'
  }
  return { fop: fopsIn(next).find((f) => f.id === fop.id), warning }
}

async function sync(user, network, body) {
  ownerOnly(network, user)
  const fop = findFop(network, String(body?.fopId ?? ''))
  if (!fop.consentAt) throw new ApiError(409, `${fop.name} ще не дав(ла) згоду в EBox`, { code: 'NO_CONSENT' })
  const fresh = await dpsOf(fop)
  const next = await update(network.id, user.id, (n) => withDps(n, fop.id, fresh))
  if (!next) throw new ApiError(404, 'ФОП не знайдено в мережі', { code: 'NOT_FOUND' })
  return { fop: fopsIn(next).find((f) => f.id === fop.id) }
}

async function remove(user, network, body) {
  const fop = findFop(network, String(body?.fopId ?? ''))
  const self = fop.userId === user.id
  if (!self) ownerOnly(network, user)
  if (self && fop.consentAt) await confirmPassword(user, body?.password)
  const open = await openShiftsOf(network, fop.id)
  if (open.length) throw new ApiError(409, `Спершу закрийте зміну (Z-звіт): ${open.join(', ')}`, { code: 'OPEN_SHIFT' })
  await update(network.id, user.id, (n) => {
    const { [fop.id]: _gone, ...fopTax } = n.fopTax ?? {}
    return { ...n, prro: stripFop(n.prro, fop.id), fops: fopsIn(n).filter((f) => f.id !== fop.id), fopTax }
  })
  return { ok: true }
}

const DAY = 86400000

/** Ключ, яким читати дані ФОП у ДПС: власника — його, підключеного — лише після згоди. */
async function kepOfFop(network, fopId) {
  const own = fopId === OWNER_FOP
  const fop = own ? null : findFop(network, fopId)
  if (fop && !fop.consentAt) throw new ApiError(409, `${fop.name} ще не дав(ла) згоду в EBox`, { code: 'NO_CONSENT' })
  const kep = await loadKepForSigning(own ? network.ownerId : fop.userId)
  if (!kep) throw new ApiError(409, own ? 'Завантажте свій ключ КЕП у «Налаштування акаунта → Ключ КЕП»' : `${fop.name}: ключ КЕП не завантажено в EBox`, { code: 'NO_KEP' })
  return kep
}

/** Група з облікової картки: '1' | '2' | '3' | 'general' | null (не знайшли). */
const groupOfCard = (card) => (/^[123]$/.test(String(card?.group ?? '')) ? String(card.group) : card?.singleTax === false ? 'general' : null)

/** Записати підсумок ФОП у свіжу мережу (поки читали ДПС, мережу могли змінити); ФОП відключили — нічого. */
async function saveTax(networkId, fopId, patch, userId) {
  const next = await update(networkId, userId, (n) => {
    if (fopId !== OWNER_FOP && !fopsIn(n).some((f) => f.id === fopId)) return null
    return { ...n, fopTax: { ...(n.fopTax ?? {}), [fopId]: { ...(n.fopTax?.[fopId] ?? {}), ...patch } } }
  })
  return next?.fopTax?.[fopId] ?? null
}

async function tax(user, network, body) {
  ownerOnly(network, user)
  const fopId = String(body?.fopId || OWNER_FOP)
  const kep = await kepOfFop(network, fopId)
  const year = Number(body?.year) || new Date().getFullYear()
  const saved = network.fopTax?.[fopId] ?? {}
  // група — з кабінету раз на добу (чи на «Оновити»); кабінет не відповів — лишається відома, показуємо причину
  let card = null
  let cardError = null
  const tin = String(kep.info?.taxId ?? '')
  if (body?.refresh || !saved.cardAt || saved.tin !== tin || Date.now() - new Date(saved.cardAt).getTime() > DAY) {
    try {
      const c = await payerCardOfKey(kep)
      card = { group: groupOfCard(c), vat: Boolean(c.vatPayer), cardAt: new Date().toISOString(), tin }
    } catch (error) {
      cardError = error?.message ?? 'Кабінет ДПС не відповів'
    }
  }
  const income = await incomeOfKey(kep, year)
  const sum = (list) => list.reduce((a, z) => a + (Number(z.realiz) || 0) - (Number(z.ret) || 0), 0)
  const round2 = (v) => Math.round(v * 100) / 100
  // чеки — Z-звіти ДПС (готівка й картка); + надходження на рахунок без чека з виписки самого ФОП (server/bank.js) —
  // повний дохід, як у декларації (рішення власника 2026-11-30); мережі — лише суми, виписку бачить сам ФОП
  const checks = round2(sum(income.zreps) + (year === new Date().getFullYear() ? sum(income.open) : 0))
  const holder = fopSignerId(network, fopId)
  let bank = null
  if (holder) {
    try {
      const b = await bankIncomeOf(holder, { from: `${year}-01-01`, to: `${year + 1}-01-01`, tin })
      bank = { connected: b.connected, income: b.connected ? b.income : 0, gaps: b.gaps.map((g) => ({ bank: g.bank, from: g.from, to: g.to, error: g.error })) }
    } catch (error) {
      console.warn('[fops] виписка банку', error?.message)
    }
  }
  const total = round2(checks + (bank?.income ?? 0))
  let entry = { ...saved, ...(card ?? {}) }
  if (income.done || card) {
    const sums = income.done ? { year, income: total, checks, bank: bank?.connected ? bank.income : null, bankGaps: bank?.gaps.length ?? 0, at: new Date().toISOString(), tin } : {}
    entry = await saveTax(network.id, fopId, { ...(card ?? {}), ...sums }, user.id)
  }
  return { ...income, total, checks, bank, tax: entry, cardError }
}

/**
 * Людину прибирають із мережі (звільнили чи вийшла сама, server/members.js) — її ФОП відключається: мережа без нього
 * (ГО, касири, підсумок доходу). Відкрита зміна на його касах — відмова: спершу Z-звіт.
 */
export async function detachMemberFop(network, userId) {
  const fop = fopsIn(network).find((f) => f.userId === userId)
  if (!fop) return network
  const open = await openShiftsOf(network, fop.id)
  if (open.length) throw new ApiError(409, `${fop.name}: спершу закрийте зміну (Z-звіт) — ${open.join(', ')}`, { code: 'OPEN_SHIFT' })
  const { [fop.id]: _gone, ...fopTax } = network.fopTax ?? {}
  return { ...network, prro: stripFop(network.prro, fop.id), fops: fopsIn(network).filter((f) => f.id !== fop.id), fopTax }
}

/** Людина завантажила ключ з ІНШИМ РНОКПП — її ФОП у мережах (з попереднім РНОКПП) відключається. */
export async function fopKeyChanged(userId, taxId) {
  const { rows } = await pool.query("SELECT id FROM records WHERE collection = 'networks' AND NOT deleted AND data->'fops' @> $1::jsonb", [JSON.stringify([{ userId }])])
  for (const { id } of rows) {
    await update(id, userId, (network) => {
      const gone = fopsIn(network).filter((f) => f.userId === userId && String(f.taxId) !== String(taxId))
      if (!gone.length) return null
      let prro = network.prro
      const fopTax = { ...(network.fopTax ?? {}) }
      for (const fop of gone) {
        prro = stripFop(prro, fop.id)
        delete fopTax[fop.id]
      }
      return { ...network, prro, fopTax, fops: fopsIn(network).filter((f) => !gone.includes(f)) }
    })
  }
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
    case 'tax':
      return tax(user, network, body)
    default:
      throw new ApiError(400, 'Невідома дія', { code: 'BAD_ACTION' })
  }
}

/**
 * Людина видалила свій ключ КЕП — її ГО й касири зникають з усіх мереж, де вона ФОП (магазини → «Каса без ПРРО»);
 * сам запис ФОП лишається (новий ключ → власник «Оновити з ДПС»). Для ФОП власника — lib/prro forgetPrroOfOwner.
 */
export async function forgetFopsOf(userId) {
  const { rows } = await pool.query("SELECT id FROM records WHERE collection = 'networks' AND NOT deleted AND data->'fops' @> $1::jsonb", [JSON.stringify([{ userId }])])
  for (const { id } of rows) {
    await update(id, userId, (network) => {
      let prro = network.prro
      for (const fop of fopsIn(network).filter((f) => f.userId === userId)) prro = stripFop(prro, fop.id)
      return { ...network, prro, fops: fopsIn(network).map((f) => (f.userId === userId ? { ...f, syncedAt: null } : f)) }
    })
  }
}
