/**
 * Ліцензії магазину на підакцизні товари (власник 2026-12-09: «если фоп позволяет продавать акцизные товары мы это указываем…»;
 * сторінка — варіант B «Список ліцензій»). Закон № 3817-IX (з 01.01.2025): ліцензія — на кожне місце торгівлі окремо,
 * безстрокова; роздрібні види — алкогольні напої (пиво — теж за нею), сидр і перрі (без спирту), тютюнові вироби (стіки —
 * на практиці теж), рідини для е-сигарет. Номер — з витягу з реєстру (сам реєстр під час воєнного стану закритий, тож вписують
 * руками). Магазин без потрібної ліцензії — каса такий товар не пробиває (sale-page), у товарі — підказка.
 *
 * store.licenses = [{ id, kind, number, from }] — from «РРРР-ММ-ДД».
 */
import { exciseHeading, uktzedDigits } from '@/lib/excise'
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

/** Чи може магазин продати товар: { ok, need } — need — назва потрібної ліцензії («алкоголь»), коли ні. */
export function licenseCheck(store, product) {
  const kinds = licenseKindsFor(product?.uktzed)
  if (!kinds) return { ok: true, need: null }
  const have = new Set(licensesOf(store).map((l) => l.kind))
  if (kinds.some((k) => have.has(k))) return { ok: true, need: null }
  return { ok: false, need: LICENSE_KINDS[kinds.at(-1)].label.toLowerCase() }
}

/** «01.03.2025» з «2025-03-01». */
export const licenseDate = (iso) => (/^\d{4}-\d{2}-\d{2}$/.test(iso ?? '') ? iso.split('-').reverse().join('.') : '')

/** Рядок стану ліцензії: «№ 990012345678 · з 01.03.2025». */
export const licenseLine = (l) => [l.number && `№ ${l.number}`, l.from && `з ${licenseDate(l.from)}`].filter(Boolean).join(' · ') || 'Номер не вписано'

/** Зберегти ліцензію магазину (нова — без id). Повертає id. */
export async function saveLicense(networkId, storeId, { id, kind, number, from }) {
  const clean = { id: id || crypto.randomUUID(), kind, number: String(number ?? '').trim(), from: from || '' }
  await updateOwnNetwork(networkId, (network) => ({
    ...network,
    stores: network.stores.map((s) => {
      if (s.id !== storeId) return s
      const list = licensesOf(s)
      return { ...s, licenses: list.some((l) => l.id === clean.id) ? list.map((l) => (l.id === clean.id ? clean : l)) : [...list, clean] }
    }),
  }))
  return clean.id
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
