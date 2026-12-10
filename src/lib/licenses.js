/**
 * Ліцензії магазину на підакцизні товари (власник 2026-12-09: «если фоп позволяет продавать акцизные товары мы это указываем…»;
 * сторінка — варіант B «Список ліцензій»). Закон № 3817-IX (з 01.01.2025): ліцензія — на кожне місце торгівлі окремо,
 * безстрокова; роздрібні види — алкогольні напої (пиво — теж за нею), сидр і перрі (без спирту), тютюнові вироби (стіки —
 * на практиці теж), рідини для е-сигарет. Номер — з витягу з реєстру (сам реєстр під час воєнного стану закритий, тож вписують
 * руками). Магазин без потрібної ліцензії — каса такий товар не пробиває (sale-page), у товарі — підказка.
 *
 * store.licenses = [{ id, kind, number, from, address?, prros?, ended?, endedAt?, source? }] — from «РРРР-ММ-ДД»; address, prros
 * (фіскальні номери кас у ліцензії), ended — з витягу в кабінеті ДПС (server/licenses.js, source: 'dps'), вручну — лише перші три.
 */
import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser } from '@/lib/auth'
import { exciseHeading, uktzedDigits } from '@/lib/excise'
import { kasaPrro, kasyOf } from '@/lib/kasy-core'
import { updateOwnNetwork } from '@/lib/networks'
import { uktzedName } from '@/lib/uktzed-codes'

export const LICENSE_KINDS = {
  alcohol: { label: 'Алкоголь', hint: 'Горілка, коньяк, вино, пиво — усе алкогольне' },
  cider: { label: 'Сидр і перрі', hint: 'Лише сидр і перрі без спирту — окрема, дешевша ліцензія' },
  tobacco: { label: 'Тютюн', hint: 'Сигарети, сигари, тютюн, стіки' },
  liquids: { label: 'Рідини для е-сигарет', hint: 'Рідини з нікотином і без' },
}
export const LICENSE_ORDER = ['alcohol', 'cider', 'tobacco', 'liquids']

export const licensesOf = (store) => (Array.isArray(store?.licenses) ? store.licenses : [])
/** Чинні ліцензії: припинену (за даними ДПС) каса не враховує. */
const activeOf = (store) => licensesOf(store).filter((l) => !l.ended)

/**
 * Які ліцензії дозволяють продавати товар з цим кодом УКТЗЕД (будь-яка з них) — або null, якщо товар не підакцизний.
 * Сидр і перрі (2206 00 31/51/81) — за ліцензією на сидр чи на алкоголь; інше з 2203–2208 — лише алкоголь;
 * 2402–2403 і стіки — тютюн; рідини (2404 12, 2404 19 90 10 — за назвою в переліку) — рідини.
 */
export function licenseKindsFor(uktzed) {
  const heading = exciseHeading(uktzed)
  if (!heading) return null
  const digits = uktzedDigits(uktzed)
  const name = uktzedName(digits) ?? ''
  if (heading.kind === 'alcohol') return /сидр|перрі/i.test(name) ? ['cider', 'alcohol'] : ['alcohol']
  if (/рідин/i.test(name)) return ['liquids']
  return ['tobacco']
}

/**
 * Чи може магазин продати товар: { ok, need, kasa } — need — назва потрібної ліцензії («алкоголь»), коли ні.
 * fiscal — фіскальний номер каси, з якої продаємо (null — каса без ПРРО; undefined — каса не важлива, напр. картка товару):
 * підакцизне — лише з каси, яка є в ліцензії (власник 2026-12-10: «если там нету такой кассы … продажа просто будет не доступна»;
 * податкова звіряє ФН каси з ліцензією). kasa: true — ліцензія є, але цієї каси в ній немає.
 */
export function licenseCheck(store, product, fiscal) {
  const kinds = licenseKindsFor(product?.uktzed)
  if (!kinds) return { ok: true, need: null, kasa: false }
  const need = LICENSE_KINDS[kinds.at(-1)].label.toLowerCase()
  const fit = activeOf(store).filter((l) => kinds.includes(l.kind))
  if (!fit.length) return { ok: false, need, kasa: false }
  if (fiscal === undefined) return { ok: true, need: null, kasa: false }
  // внесена вручну до перевірки в ДПС (до 2026-12-10) — кас у ній EBox не знає: продаж лише після «видалити й додати знову»
  if (!fit.some((l) => l.source === 'dps')) return { ok: false, need, kasa: false, unverified: true }
  if (fiscal && fit.some((l) => (l.prros ?? []).map(String).includes(String(fiscal)))) return { ok: true, need: null, kasa: false }
  return { ok: false, need, kasa: true }
}

/** Повідомлення каси, коли licenseCheck не пускає: { title, text }. */
export function licenseNotice(check, { store, fiscal, kasaName, product }) {
  const what = product?.name ? `«${product.name}»` : 'Цей товар'
  if (check.unverified) {
    return { title: `Ліцензію на ${check.need} не перевірено в ДПС`, text: `${what} поки не продати. Власник: «Підакцизні товари» › ліцензія › ⋯ › «Видалити», потім «Додати ліцензію» — EBox звірить її з кабінетом ДПС.` }
  }
  if (!check.kasa) {
    return { title: `Немає ліцензії на ${check.need}`, text: `${what} не можна продати в магазині «${store.name}». Ліцензію додає власник: «Магазини й склади» › ${store.name} › «Підакцизні товари».` }
  }
  if (!fiscal) return { title: 'Каса без ПРРО', text: `${what} продають лише з каси ПРРО, яка є в ліцензії на ${check.need}.` }
  return {
    title: `Каси ${kasaLabel(kasaName, fiscal)} немає в ліцензії`,
    text: `Продаж ${what} через цю касу неможливий. Щоб вона теж могла продавати, зареєструйте її в ліцензії на ${check.need} в кабінеті ДПС, потім у EBox: «Підакцизні товари» › ліцензія › ⋯ › «Оновити з ДПС».`,
  }
}

/** Номер ліцензії в Єдиному реєстрі ліцензіатів ДПС — рівно 17 цифр (код органу, вид, рік, порядковий: 26150318202600962). */
export const LICENSE_DIGITS = 17
export const LICENSE_NUMBER = /^\d{17}$/

/** «01.03.2025» з «2025-03-01». */
export const licenseDate = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '') ? iso.split('-').reverse().join('.') : '')

/** Рядок стану ліцензії: «№ 26150318202600962 · з 01.03.2025». */
export const licenseLine = (l) => [l.number && `№ ${l.number}`, l.from && `з ${licenseDate(l.from)}`].filter(Boolean).join(' · ') || 'Номер не вписано'

/**
 * Додати ліцензію магазину — лише перевірену в ДПС (dps — відповідь lookupLicense: ліцензія цього ФОП і цього магазину).
 * Змінити не можна (власник 2026-12-10): лише видалити й додати знову. Повертає id.
 */
export async function saveLicense(networkId, storeId, { kind, number, from, dps }) {
  if (!dps) throw new Error('Ліцензію додають лише після перевірки в ДПС')
  const license = {
    id: crypto.randomUUID(),
    kind,
    number: String(number ?? '').trim(),
    from: from || '',
    source: 'dps',
    address: dps.address || '',
    prros: dps.prros ?? [],
    ended: Boolean(dps.ended),
    endedAt: dps.endedAt ?? null,
    checkedAt: new Date().toISOString(),
  }
  await updateOwnNetwork(networkId, (network) => ({
    ...network,
    stores: network.stores.map((s) => (s.id === storeId ? { ...s, licenses: [...licensesOf(s), license] } : s)),
  }))
  return license.id
}

/** Оновити ліцензію даними з ДПС (каси, адреса, припинення) — після змін у кабінеті ДПС. dps — license з lookupLicense. */
export async function refreshLicense(networkId, storeId, licenseId, dps) {
  const patch = { address: dps.address || '', prros: dps.prros ?? [], ended: Boolean(dps.ended), endedAt: dps.endedAt ?? null, checkedAt: new Date().toISOString() }
  await updateOwnNetwork(networkId, (network) => ({
    ...network,
    stores: network.stores.map((s) => (s.id === storeId ? { ...s, licenses: licensesOf(s).map((l) => (l.id === licenseId ? { ...l, ...patch } : l)) } : s)),
  }))
}

export async function deleteLicense(networkId, storeId, licenseId) {
  await updateOwnNetwork(networkId, (network) => ({
    ...network,
    stores: network.stores.map((s) => {
      if (s.id !== storeId) return s
      const rest = licensesOf(s).filter((l) => l.id !== licenseId)
      const { licenses: _old, ...other } = s
      return rest.length ? { ...other, licenses: rest } : other
    }),
  }))
}

/**
 * Знайти ліцензію за номером у кабінеті ДПС (server/licenses.js) → { found, license?, reason?, message? }.
 * Лише власник; не його, не цього магазину, припинена, без ключа КЕП чи без витягу — found: false і message (чому).
 */
export function lookupLicense(networkId, storeId, number) {
  const user = getCurrentUser()
  return apiFetch('/api/licenses', { token: getAccountToken(user?.id), body: { action: 'lookup', networkId, storeId, number }, timeout: 60_000 })
}

/**
 * Каси магазину, яких немає в ліцензії: [{ name, fiscal }] (власник 2026-12-10: «2 кассы в магазине а в лицензии 1 — сообщить,
 * что той кассы нет в лицензии, продажа через неё невозможна»). Без списку кас у ліцензії — [].
 */
export function kasasMissing(network, storeId, license) {
  const missing = new Set(prrosMissing(network, storeId, license))
  return kasyOf(network, storeId)
    .map((k) => ({ name: k.name, fiscal: String(kasaPrro(network, k)?.fiscalNumber ?? '') }))
    .filter((k) => missing.has(k.fiscal))
}

/** «Каса 2» (ФН 4000123456) — для повідомлень. */
export const kasaLabel = (name, fiscal) => (name && !String(name).includes(String(fiscal)) ? `«${name}» (ФН ${fiscal})` : `ФН ${fiscal}`)

/** Фіскальні номери кас (ПРРО з ДПС) магазину. */
export function storePrroNumbers(network, storeId) {
  return [...new Set(kasyOf(network, storeId).map((k) => kasaPrro(network, k)?.fiscalNumber).filter(Boolean).map(String))]
}

/**
 * Каси магазину, яких немає в ліцензії (за витягом ДПС). Без списку кас у ліцензії (внесена вручну) — [] (перевірити нічим).
 * Податкова на перевірці звіряє ФН каси з ліцензією — такої каси для підакцизного там бути не повинно.
 */
export function prrosMissing(network, storeId, license) {
  if (!Array.isArray(license?.prros)) return []
  const inLicense = new Set(license.prros.map(String))
  return storePrroNumbers(network, storeId).filter((n) => !inLicense.has(n))
}
