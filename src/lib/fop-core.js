/**
 * Кілька ФОП в одній мережі (рішення власника 2026-11-29, макет «Кілька ФОП у мережі»). Спільне для сервера й сторінки.
 *
 * Власник мережі — головний: він додає ФОП (людину зі своєї мережі з ключем КЕП, напр. сестру, щоб не перевищувати
 * ліміти), сам налаштовує її магазини, каси й права. Від ФОП — лише ключ КЕП у своєму акаунті й одна згода
 * «Дозволити» (сервер підписуватиме її ключем запити до ДПС і чеки «від імені ФОП»).
 *
 * Дані:
 *   network.fops = [{ id, userId, name, taxId, addedAt, consentAt | null, syncedAt | null }] — пише лише сервер (server/fops.js);
 *   network.prro.units / cashiers — як і раніше, але з fopId у кожної ГО й касира іншого ФОП. Без fopId — ФОП власника
 *   (OWNER_FOP), тобто все, що було до 2026-11-29, лишається як є.
 * Магазин належить тому ФОП, чию господарську одиницю (ГО) до нього прив’язано; без ГО — «Каса без ПРРО».
 */

export const OWNER_FOP = 'owner'

/** ФОП ГО чи касира: fopId або ФОП власника. */
export const fopIdOf = (item) => item?.fopId ?? OWNER_FOP

const prroData = (network) => (network?.prro?.source === 'dps' ? network.prro : null)

/** ФОП власника + підключені: [{ id, userId, name, taxId, own, consentAt, syncedAt }]. */
export function fopsOf(network) {
  const prro = prroData(network)
  const ownerUnits = (prro?.units ?? []).filter((u) => fopIdOf(u) === OWNER_FOP)
  const owner = {
    id: OWNER_FOP,
    userId: network?.ownerId ?? null,
    name: prro?.subject?.name ?? ownerUnits[0]?.orgName ?? null,
    taxId: prro?.subject?.taxId ?? ownerUnits[0]?.tin ?? null,
    own: true,
    consentAt: null,
    syncedAt: ownerUnits.length || prro?.subject ? (prro?.syncedAt ?? null) : null,
  }
  return [owner, ...(Array.isArray(network?.fops) ? network.fops : []).map((f) => ({ ...f, own: false }))]
}

/** ФОП за id або null. */
export const fopById = (network, fopId) => fopsOf(network).find((f) => f.id === fopId) ?? null

/** ГО магазину або null. */
export const unitOfStoreIn = (network, storeId) => prroData(network)?.units.find((u) => u.storeId === storeId) ?? null

/** ФОП магазину (id) або null — ГО не прив’язано («Каса без ПРРО»). */
export function fopOfStore(network, storeId) {
  const unit = unitOfStoreIn(network, storeId)
  return unit ? fopIdOf(unit) : null
}

/** Касири ДПС цього ФОП. */
export const cashiersOfFop = (network, fopId) => (prroData(network)?.cashiers ?? []).filter((c) => fopIdOf(c) === fopId)

/** Чий ключ КЕП — «сам ФОП» (cashierId 'owner'): власника для його ФОП, людини-ФОП для її магазинів. */
export function fopSignerId(network, fopId) {
  if (!fopId || fopId === OWNER_FOP) return network?.ownerId ?? null
  const fop = (network?.fops ?? []).find((f) => f.id === fopId)
  return fop?.consentAt ? fop.userId : null
}

/** Коротко для списків: «ФОП Шевчук Ірина» або запасний підпис. */
export const fopLabel = (fop) => fop?.name || (fop?.own ? 'ФОП власника' : 'ФОП')

export const normalizeAddress = (text = '') =>
  text
    .toLocaleLowerCase('uk')
    .replace(/[«»"'.,]/g, ' ')
    .replace(/\b(м|вул|просп|пр|буд)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

/**
 * Нові дані ДПС одного ФОП → prro мережі. ГО й касири інших ФОП не змінюються; у цього ФОП зберігаються прив’язки
 * до магазинів, режими, термінали, пристрої; нові ГО прив’язуються самі до магазину без ГО з тією самою адресою.
 *   fresh — { units, cashiers } (lib/dps-core); stores — магазини мережі; subject — лише для ФОП власника.
 */
export function mergeFopSync(prro, fopId, fresh, stores, { subject, now = new Date().toISOString() } = {}) {
  const current = prro?.source === 'dps' ? prro : null
  const mine = (x) => fopIdOf(x) === fopId
  const old = (current?.units ?? []).filter(mine)
  const others = (current?.units ?? []).filter((u) => !mine(u))
  const previous = new Map(old.map((u) => [u.id, u]))
  const kept = new Map(old.flatMap((u) => u.registrars.map((r) => [r.id, r])))
  const storeIds = new Set(stores.map((s) => s.id))
  const taken = new Set(others.map((u) => u.storeId).filter(Boolean))
  const tag = fopId === OWNER_FOP ? {} : { fopId }

  const units = fresh.units.map((unit) => {
    const was = previous.get(unit.id)
    const storeId = was?.storeId && storeIds.has(was.storeId) && !taken.has(was.storeId) ? was.storeId : null
    if (storeId) taken.add(storeId)
    return {
      ...unit,
      ...tag,
      storeId,
      registrars: unit.registrars.map((r) => {
        const k = kept.get(r.id)
        return {
          ...r,
          mode: k?.mode ?? 'test',
          ...(k?.runtime ? { runtime: k.runtime } : {}),
          ...(k?.deviceId ? { deviceId: k.deviceId, deviceName: k.deviceName } : {}),
          ...(k?.terminal ? { terminal: k.terminal } : {}),
        }
      }),
    }
  })
  for (const unit of units) {
    if (unit.storeId) continue
    const match = stores.find((s) => !taken.has(s.id) && s.address && normalizeAddress(s.address) === normalizeAddress(unit.address))
    if (match) {
      unit.storeId = match.id
      taken.add(match.id)
    }
  }
  const cashiers = fresh.cashiers.map((c) => ({ ...c, ...tag, ...(fopId === OWNER_FOP ? {} : { id: `${fopId}:${c.id}` }) }))
  return {
    ...(current ?? {}),
    source: 'dps',
    syncedAt: fopId === OWNER_FOP ? now : (current?.syncedAt ?? now),
    units: [...others, ...units.filter((u) => u.registrars.some((r) => !r.closed) || u.storeId)],
    cashiers: [...(current?.cashiers ?? []).filter((c) => !mine(c)), ...cashiers],
    ...(fopId === OWNER_FOP ? { subject } : {}),
  }
}

/** Прибрати ГО й касирів ФОП з prro (ключ видалено, ФОП відключено). Магазини цих ГО → «Каса без ПРРО». */
export function stripFop(prro, fopId) {
  if (!prro) return prro
  const keep = (x) => fopIdOf(x) !== fopId
  const next = { ...prro, units: (prro.units ?? []).filter(keep), cashiers: (prro.cashiers ?? []).filter(keep) }
  if (fopId === OWNER_FOP) delete next.subject
  // нічого не лишилось — каси не отримано
  return next.units.length || next.cashiers.length || next.subject ? next : null
}

/**
 * Запис prro з пристрою (налаштування кас): ГО й касирів ПІДКЛЮЧЕНИХ ФОП додає й прибирає лише сервер (server/fops.js),
 * тож зі старого знімка вони не зникнуть, а чужі не з’являться; у їхніх ГО пристрій змінює лише прив’язку до магазину,
 * режими кас і термінали. ФОП власника — як і раніше, цілком з пристрою власника.
 */
export function guardFopPrro(oldPrro, incoming) {
  const isFop = (x) => fopIdOf(x) !== OWNER_FOP
  if (!incoming || typeof incoming !== 'object') {
    // власник прибрав свої каси (видалив ключ) — каси підключених ФОП лишаються
    const units = (oldPrro?.units ?? []).filter(isFop)
    return units.length ? { source: 'dps', syncedAt: oldPrro.syncedAt, units, cashiers: (oldPrro.cashiers ?? []).filter(isFop) } : incoming
  }
  const oldUnits = (oldPrro?.units ?? []).filter(isFop)
  const sent = new Map((incoming.units ?? []).filter(isFop).map((u) => [u.id, u]))
  const units = oldUnits.map((was) => {
    const now = sent.get(was.id)
    if (!now) return was
    const regs = new Map((now.registrars ?? []).map((r) => [r.id, r]))
    return {
      ...was,
      storeId: now.storeId ?? null,
      registrars: was.registrars.map((r) => {
        const n = regs.get(r.id)
        if (!n) return r
        const next = { ...r, mode: n.mode ?? r.mode }
        if (n.terminal) next.terminal = n.terminal
        else delete next.terminal
        return next
      }),
    }
  })
  // одна ГО на магазин: якщо ГО власника стала на магазин, ГО ФОП з нього знімається, і навпаки — за даними пристрою
  const ownerUnits = (incoming.units ?? []).filter((u) => !isFop(u))
  const ownerStores = new Set(ownerUnits.map((u) => u.storeId).filter(Boolean))
  const fixed = units.map((u) => (u.storeId && ownerStores.has(u.storeId) && sent.get(u.id)?.storeId !== u.storeId ? { ...u, storeId: null } : u))
  return {
    ...incoming,
    units: [...ownerUnits, ...fixed],
    cashiers: [...(incoming.cashiers ?? []).filter((c) => !isFop(c)), ...(oldPrro?.cashiers ?? []).filter(isFop)],
  }
}
