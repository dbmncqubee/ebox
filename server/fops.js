/**
 * Організації в мережі (рішення власника 2026-12-01, як у Checkbox): ОДИН КЛЮЧ КЕП = ОДНА ОРГАНІЗАЦІЯ, ключі — у власника
 * («Організації», server/kep.js). Чужих ФОП, підключених зі своїх акаунтів, більше немає.
 *
 * POST /api/fops { action: 'sync', networkId } — лише власник мережі: каси й касири з ДПС УСІХ його організацій (кожна — своїм
 * ключем) → network.prro (ГО з fopId = код організації); організації, чий ключ видалено, — з мережі геть (їхні магазини →
 * «Каса без ПРРО»).
 */
import { dpsPick, mapOperators, mapTaxObjects } from '../src/lib/dps-core.js'
import { fopsOf, mergeFopSync, stripFop } from '../src/lib/fop-core.js'
import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { materialFromStored } from './fiscal/signer.js'
import { loadKepForSigning, orgsOf } from './kep.js'
import { command } from './dps-command.js'
import { writeServerRecords } from './sync.js'

const save = (network, userId) => writeServerRecords([{ collection: 'networks', id: network.id, data: network }], userId)
const lanes = new Map()
/**
 * Зміна мережі по черзі (на цьому сервері): fn(свіжа мережа з бази) → нова мережа (пишемо) або null (нічого). Повільне
 * (запити до ДПС) — ДО update, тут лише злиття: два запити разом не затирають одне одного.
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

const ownerOnly = (network, user) => {
  if (network.ownerId !== user.id) throw new ApiError(403, 'Організації мережі налаштовує лише власник', { code: 'FORBIDDEN' })
}

/** Назва організації: з кабінету ДПС → з ключа («ФОП Прізвище Ім’я По батькові» / назва юрособи). */
function orgName(org) {
  if (org.payer?.name) return org.payer.name
  const info = org.info ?? {}
  if (info.organization && !/^фізична особа/i.test(info.organization)) return info.organization
  const cap = (w) => w.charAt(0).toLocaleUpperCase('uk') + w.slice(1).toLocaleLowerCase('uk')
  const full = String(info.owner ?? '').trim().split(/\s+/).filter(Boolean).map(cap).join(' ')
  return full ? `ФОП ${full}` : `Організація ${org.taxId}`
}

/** Каси й касири організації з ДПС, запити підписані її ключем на сервері → { units, cashiers }. */
async function dpsOf(network, org) {
  const kep = await loadKepForSigning(`${network.ownerId}|${org.taxId}`)
  if (!kep) throw new ApiError(409, 'Ключ організації не знайдено', { code: 'NO_KEP' })
  const material = materialFromStored(kep.material)
  // ДПС не приймає паралельних запитів одним ключем — одна черга на код (server/dps-command.js)
  const cmd = (body) => command(material, kep.info?.issuer, body, { lane: org.taxId })
  const objects = mapTaxObjects(await cmd({ Command: 'Objects' }))
  const operators = mapOperators(await cmd({ Command: 'Operators' }))
  // реквізити для чека: якщо ДПС не дала назву чи код ГО — беремо з організації
  const name = orgName(org)
  const units = objects.map((u) => ({ ...u, orgName: u.orgName ?? name, tin: u.tin ?? org.taxId }))
  await probeAccess(network, org, { material, issuer: kep.info?.issuer }, units, operators)
  return { units, cashiers: operators }
}

/**
 * На яких ПРРО може працювати кожен касир (власник 2026-12-05: «тут должны быть только те которые привязаны к ключу»).
 * У відповіді Operators прив’язки касира до ПРРО немає, тож питаємо ДПС «Запит стану ПРРО» (TransactionsRegistrarState)
 * ключем касира: 401 — касира на цьому ПРРО не зареєстровано. Перевіряємо ключі, які є в EBox: організації (касир «сам
 * ФОП» — 'owner') і касирів ДПС, чиї ключі завантажили люди мережі. → registrar.access = { 'owner' | id касира: true | false };
 * чого не вдалося перевірити (ДПС не відповіла, ключа немає) — у access немає, і такий ПРРО у виборі лишається.
 * Різні ключі — паралельно (у кожного своя черга в ДПС), ПРРО одного ключа — по одному.
 */
async function probeAccess(network, org, orgKey, units, operators) {
  const open = units.flatMap((u) => u.registrars.filter((r) => !r.closed))
  if (!open.length) return
  const people = [network.ownerId, ...(network.memberIds ?? [])]
  const { rows } = await pool.query('SELECT user_id, tax_id FROM kep_orgs WHERE user_id = ANY($1) ORDER BY created_at, tax_id', [people])
  // ключ → кого з касирів він підписує: ключ організації — 'owner' і сам ФОП у списку касирів
  const signers = new Map([[org.taxId, { key: orgKey, ids: ['owner'] }]])
  for (const c of operators) {
    if (!c.taxId) continue
    const s = signers.get(c.taxId)
    if (s) {
      s.ids.push(c.id)
      continue
    }
    const row = rows.find((r) => String(r.tax_id) === String(c.taxId))
    if (row) signers.set(c.taxId, { ref: `${row.user_id}|${row.tax_id}`, ids: [c.id] })
  }
  await Promise.all(
    [...signers].map(async ([taxId, s]) => {
      let key = s.key
      if (!key) {
        const kep = await loadKepForSigning(s.ref).catch(() => null)
        if (!kep) return
        key = { material: materialFromStored(kep.material), issuer: kep.info?.issuer }
      }
      for (const r of open) {
        let allowed
        try {
          const rs = await command(key.material, key.issuer, { Command: 'TransactionsRegistrarState', NumFiscal: Number(r.fiscalNumber), IncludeTaxObject: true }, { lane: taxId })
          allowed = true
          // ДПС каже, до якої ГО насправді належить ПРРО: інша, ніж та, де він у списку Objects, — у цій ГО його не показуємо
          const obj = rs?.TaxObject ?? null
          const objId = obj ? dpsPick(obj, 'TaxObjGuid', 'Entity', 'TaxObjId') : null
          if (objId != null) r.taxObjectId = `go-${objId}`
        } catch (error) {
          if (error?.code !== 'DPS_NO_ACCESS') {
            // не вдалося перевірити — у виборі лишається, а сторінка показує, що відповіла ДПС
            r.accessErrors = { ...(r.accessErrors ?? {}), ...Object.fromEntries(s.ids.map((id) => [id, String(error?.message ?? 'ДПС не відповіла').slice(0, 200)])) }
            continue
          }
          allowed = false
        }
        r.access = { ...(r.access ?? {}), ...Object.fromEntries(s.ids.map((id) => [id, allowed])) }
      }
    })
  )
}

/**
 * Працівник завантажив свій ключ касира (server/kep.js; власник 2026-12-10) — у мережах, де він працює і де ДПС знає касира з
 * його РНОКПП, питаємо ДПС його ключем, на яких ПРРО цей касир є (registrar.access, як probeAccess). Без «Оновити з ДПС».
 */
export async function probeMemberKey(userId, taxId) {
  const kep = await loadKepForSigning(`${userId}|${taxId}`).catch(() => null)
  if (!kep) return
  const key = { material: materialFromStored(kep.material), issuer: kep.info?.issuer }
  const { rows } = await pool.query("SELECT id FROM records WHERE collection = 'networks' AND NOT deleted AND data->'memberIds' ? $1", [userId])
  for (const { id } of rows) {
    const network = await loadNetwork(id).catch(() => null)
    const cashier = (network?.prro?.cashiers ?? []).find((c) => c.taxId && String(c.taxId) === String(taxId))
    if (!cashier) continue
    const open = (network.prro.units ?? []).flatMap((u) => (u.registrars ?? []).filter((r) => !r.closed))
    const found = new Map()
    for (const r of open) {
      try {
        await command(key.material, key.issuer, { Command: 'TransactionsRegistrarState', NumFiscal: Number(r.fiscalNumber) }, { lane: String(taxId) })
        found.set(r.id, { allowed: true })
      } catch (error) {
        found.set(r.id, error?.code === 'DPS_NO_ACCESS' ? { allowed: false } : { error: String(error?.message ?? 'ДПС не відповіла').slice(0, 200) })
      }
    }
    if (!found.size) continue
    await update(id, network.ownerId, (n) => ({
      ...n,
      prro: {
        ...n.prro,
        units: (n.prro?.units ?? []).map((u) => ({
          ...u,
          registrars: (u.registrars ?? []).map((r) => {
            const got = found.get(r.id)
            if (!got) return r
            if (got.error) return { ...r, accessErrors: { ...(r.accessErrors ?? {}), [cashier.id]: got.error } }
            return { ...r, access: { ...(r.access ?? {}), [cashier.id]: got.allowed } }
          }),
        })),
      },
    }))
  }
}

/**
 * Касир додав свій ключ (server/cashier-keys.js): продає від свого ключа (власник потім може вимкнути) і — свіжі каси й касири
 * з ДПС ключами організацій власника (там же probeAccess перевірить і ключ касира). Не вийшло — хоча б його ключем.
 */
export async function afterCashierKey(networkId, userId, taxId) {
  const before = await loadNetwork(networkId)
  if (!before) return
  const network = await update(networkId, before.ownerId, (n) => {
    const list = (n.ownKeySigners ?? []).map(String)
    return list.includes(String(userId)) ? null : { ...n, ownKeySigners: [...list, String(userId)] }
  })
  const fresh = network ?? (await loadNetwork(networkId))
  if (!fresh?.prro) return
  // каси й касири з ДПС (касира могли щойно зареєструвати) — і його ключем: на яких ПРРО він є
  await sync({ id: fresh.ownerId }, fresh).catch((error) => console.error('afterCashierKey sync', error?.message))
  await probeMemberKey(userId, taxId)
}

/** «Оновити з ДПС»: каси всіх організацій власника → мережа. → { orgs: [{ taxId, name, units, error }] } */
async function sync(user, network) {
  ownerOnly(network, user)
  const orgs = await orgsOf(network.ownerId)
  const results = []
  const fresh = []
  for (const org of orgs) {
    const name = orgName(org)
    try {
      const data = await dpsOf(network, org)
      fresh.push({ org, name, data })
      results.push({ taxId: org.taxId, name, units: data.units.length, error: null })
    } catch (error) {
      results.push({ taxId: org.taxId, name, units: null, error: error?.message ?? 'ДПС не відповіла' })
    }
  }
  const keep = new Set(orgs.map((o) => o.taxId))
  await update(network.id, user.id, (n) => {
    let prro = n.prro
    // організацію видалили з «Організацій» — її кас у мережі більше немає
    for (const fop of fopsOf(n)) if (!keep.has(fop.taxId)) prro = stripFop(prro, fop.taxId)
    for (const { org, name, data } of fresh) prro = mergeFopSync(prro, org.taxId, data, n.stores ?? [], { org: { name } })
    return { ...n, prro }
  })
  return { orgs: results }
}

export async function fops({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (body?.action === 'sync') return sync(user, network)
  throw new ApiError(400, 'Невідома дія', { code: 'BAD_ACTION' })
}

/**
 * Один раз при запуску: мережі, де ще є підключені чужі ФОП (network.fops, до 2026-12-01), — без них: їхні ГО й касири з
 * prro геть (магазини → «Каса без ПРРО»), запис fops — теж.
 */
export async function dropNetworkFops() {
  const { rows } = await pool.query("SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted AND (jsonb_array_length(COALESCE(data->'fops', '[]'::jsonb)) > 0)")
  for (const { id, data } of rows) {
    await update(id, data.ownerId, (network) => {
      let prro = network.prro
      for (const fop of network.fops ?? []) prro = stripFop(prro, fop.id)
      const { fops: _f, ...rest } = network
      return { ...rest, prro }
    })
  }
  if (rows.length) console.log(`Чужі ФОП мережі: прибрано в ${rows.length} мереж(і)`)
}

/**
 * Каси, отримані з ДПС до «Організацій» (ГО й касири без fopId і без prro.subject), — організації власника, чиїм ключем їх
 * отримано: за РНОКПП старшого касира (у ДПС це сам ФОП), а якщо його не знайдено — єдина організація власника.
 * Без цього старі каси не належать жодній організації (у «Касах» — без групи). Прив’язки магазинів і режими
 * лишаються як були. ownerId — лише його мережі (ключ щойно додали); без нього — усі (при запуску).
 */
export async function adoptLegacyUnits(ownerId = null) {
  const { rows } = await pool.query(
    `SELECT id, data FROM records WHERE collection = 'networks' AND NOT deleted AND data->'prro'->>'source' = 'dps'
       AND data->'prro'->'subject'->>'taxId' IS NULL AND ($1::text IS NULL OR data->>'ownerId' = $1)`,
    [ownerId]
  )
  let done = 0
  for (const { id, data } of rows) {
    const bare = (x) => !x.fopId
    if (![...(data.prro.units ?? []), ...(data.prro.cashiers ?? [])].some(bare)) continue
    const orgs = await orgsOf(data.ownerId)
    const senior = (data.prro.cashiers ?? []).find((c) => bare(c) && c.senior && c.taxId)
    const org = orgs.find((o) => o.taxId === senior?.taxId) ?? (orgs.length === 1 ? orgs[0] : null)
    if (!org) continue
    await update(id, data.ownerId, (n) => {
      const prro = n.prro
      if (prro?.source !== 'dps' || prro.subject?.taxId) return null
      const tag = (x) => (x.fopId ? x : { ...x, fopId: org.taxId })
      return {
        ...n,
        prro: {
          ...prro,
          units: (prro.units ?? []).map(tag),
          cashiers: (prro.cashiers ?? []).map(tag),
          orgs: { ...(prro.orgs ?? {}), [org.taxId]: prro.orgs?.[org.taxId] ?? { taxId: org.taxId, name: orgName(org), syncedAt: prro.syncedAt ?? null } },
        },
      }
    })
    done++
  }
  if (done) console.log(`Старі каси з ДПС віддано організаціям власників: ${done} мереж(і)`)
}
