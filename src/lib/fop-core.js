/**
 * Організації мережі (рішення власника 2026-12-01, як у Checkbox): ОДИН КЛЮЧ КЕП = ОДНА ОРГАНІЗАЦІЯ (ФОП чи юрособа) —
 * ключі додає власник у «Організаціях» свого акаунта (server/kep.js). Організація — за РНОКПП / ЄДРПОУ. Спільне для
 * сервера й сторінки.
 *
 * Дані мережі: network.prro.units / cashiers — ГО й касири з ДПС, у кожного fopId = РНОКПП / ЄДРПОУ організації, чиїм ключем
 * їх отримано (server/fops.js syncOrgs); network.prro.orgs = { [taxId]: { taxId, name, syncedAt } }. Старі дані (до кількох
 * організацій): ГО й касири без fopId — організації prro.subject (ключ власника). Магазин належить організації, чию
 * господарську одиницю (ГО) до нього прив’язано (сторінка магазину → «Каса»); без ГО — «Каса без ПРРО».
 */

/** Організація старих даних без коду (до «Організацій»). */
export const OWNER_FOP = 'owner'

const prroData = (network) => (network?.prro?.source === 'dps' ? network.prro : null)

/** Організація ГО чи касира: fopId або (старі дані) організація prro.subject. */
export const orgOfItem = (prro, item) => item?.fopId ?? prro?.subject?.taxId ?? OWNER_FOP

/** Організації мережі: [{ id (= taxId), taxId, name, syncedAt }] — у тому порядку, як їх отримано з ДПС. */
export function fopsOf(network) {
  const prro = prroData(network)
  if (!prro) return []
  const list = Object.values(prro.orgs ?? {})
  const subject = prro.subject?.taxId && !prro.orgs?.[prro.subject.taxId] ? [{ taxId: prro.subject.taxId, name: prro.subject.name ?? null, syncedAt: prro.syncedAt ?? null }] : []
  return [...subject, ...list].map((o) => ({ id: o.taxId, taxId: o.taxId, name: o.name ?? null, syncedAt: o.syncedAt ?? null, own: true }))
}

/** Організація магазину (taxId) або null — ГО не прив’язано («Каса без ПРРО»). */
export function orgOfStore(network, storeId) {
  const prro = prroData(network)
  const unit = prro?.units.find((u) => u.storeId === storeId)
  return unit ? orgOfItem(prro, unit) : null
}

/** Коротко для списків: «ФОП Шевчук Ірина» або запасний підпис. */
export const fopLabel = (fop) => fop?.name || (fop?.taxId ? `Організація ${fop.taxId}` : 'Організація')

const ADDRESS_SKIP = new Set(['м', 'вул', 'буд'])
/**
 * Адреса для порівняння: без регістру, розділових знаків і скорочень «м.», «вул.», «буд.». Проспект лишається («пр.» = «просп.»): вулиця
 * і проспект Шевченка — різні адреси. Словами, а не \b: у JS \b кирилиці не знає. Перевірка — scripts/address-match-selftest.mjs.
 */
export const normalizeAddress = (text = '') =>
  text
    .toLocaleLowerCase('uk')
    .replace(/[«»"'.,]/g, ' ')
    .split(/\s+/)
    .filter((word) => word && !ADDRESS_SKIP.has(word))
    .map((word) => (word === 'пр' ? 'просп' : word))
    .join(' ')

/**
 * Нові дані ДПС однієї організації → prro мережі. ГО й касири інших організацій не змінюються; у цієї зберігаються
 * прив’язки до магазинів, режими, термінали, пристрої; нові ГО прив’язуються самі до магазину без ГО з тією самою адресою.
 *   taxId — РНОКПП / ЄДРПОУ організації; fresh — { units, cashiers } (lib/dps-core); stores — магазини мережі; org — { name }.
 */
export function mergeFopSync(prro, taxId, fresh, stores, { org = {}, now = new Date().toISOString() } = {}) {
  const current = prro?.source === 'dps' ? prro : null
  const mine = (x) => orgOfItem(current, x) === taxId
  const old = (current?.units ?? []).filter(mine)
  const others = (current?.units ?? []).filter((u) => !mine(u))
  const previous = new Map(old.map((u) => [u.id, u]))
  const kept = new Map(old.flatMap((u) => u.registrars.map((r) => [r.id, r])))
  const storeIds = new Set(stores.map((s) => s.id))
  const taken = new Set(others.map((u) => u.storeId).filter(Boolean))

  const units = fresh.units.map((unit) => {
    const was = previous.get(unit.id)
    const storeId = was?.storeId && storeIds.has(was.storeId) && !taken.has(was.storeId) ? was.storeId : null
    if (storeId) taken.add(storeId)
    return {
      ...unit,
      fopId: taxId,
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
  const cashiers = fresh.cashiers.map((c) => ({ ...c, fopId: taxId }))
  return {
    ...(current ?? {}),
    source: 'dps',
    syncedAt: now,
    units: [...others, ...units.filter((u) => u.registrars.some((r) => !r.closed) || u.storeId)],
    cashiers: [...(current?.cashiers ?? []).filter((c) => !mine(c)), ...cashiers],
    orgs: { ...(current?.orgs ?? {}), [taxId]: { taxId, name: org.name ?? current?.orgs?.[taxId]?.name ?? null, syncedAt: now } },
  }
}

/** Прибрати ГО й касирів організації з prro (ключ видалено). Магазини цих ГО → «Каса без ПРРО». */
export function stripFop(prro, taxId) {
  if (!prro) return prro
  const keep = (x) => orgOfItem(prro, x) !== taxId
  const { [taxId]: _gone, ...orgs } = prro.orgs ?? {}
  const next = { ...prro, units: (prro.units ?? []).filter(keep), cashiers: (prro.cashiers ?? []).filter(keep), orgs }
  if (prro.subject?.taxId === taxId || taxId === OWNER_FOP) delete next.subject
  // нічого не лишилось — каси не отримано
  return next.units.length || next.cashiers.length || next.subject ? next : null
}
