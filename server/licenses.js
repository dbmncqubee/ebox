/**
 * Ліцензія магазину за номером (власник 2026-12-10, «Нова ліцензія» — варіант C: «лише номер, решта — зведенням»).
 *
 * Звідки дані. Єдиний реєстр ліцензіатів (алкоголь, тютюн, рідини) у відкритому API кабінету ДПС немає, а файл реєстру на
 * tax.gov.ua програмам не віддається. Зате за Порядком КМУ № 374 (п. 18) ліцензіат має «спеціальний доступ» до реєстру через
 * свій електронний кабінет, і витяг з реєстру ДПС надсилає саме туди (вхідні документи). API приватної частини кабінету
 * (cabinet.tax.gov.ua/help/api-registers-int.html) пускає з підписом КЕП самого ФОП / юрособи — ключ організації EBox уже
 * зберігає на сервері для чеків. Тож: вхідні документи → витяг з реєстру ліцензіатів → номер, вид, адреса, дата, каси.
 *
 * ⚠ Формат витягу (код документа, теги XML) на справжній ліцензії ще НЕ перевірено — розбір навмисно терпимий: шукаємо номер
 * у тексті документа, вид — за словами, каси — за 10-значними фіскальними номерами. Не знайшли — людина заповнює вручну.
 *
 * Додати можна лише перевірену ліцензію (власник 2026-12-10: «если она по ДПС действительно привязана к этому магазину —
 * добавить, если нет — написать, что лицензия не от этого магазина», «проверку по пользователю, чтобы она была именно его»):
 *   1) чия — витяг лежить у кабінеті ФОП / організації магазину (туди пускає лише її КЕП), а код ліцензіата у витягу
 *      (РНОКПП / ЄДРПОУ), якщо він там є, збігається з кодом організації;
 *   2) якого магазину — ліцензія видається на місце торгівлі (Закон № 3817-IX, ст. 41 ч. 8): у ній є каса цього магазину
 *      або її адреса — це адреса магазину;
 *   3) діє — припинену не додаємо.
 * Ручного введення немає: без перевірки ліцензію не додати.
 *
 * POST /api/licenses { action: 'lookup', networkId, storeId, number } — лише власник мережі →
 *   { found: true, license: { number, kind, from, address, prros, ended, endedAt, holder } } |
 *   { found: false, reason: 'NO_KEP' | 'NOT_FOUND' | 'DPS_ERROR' | 'OTHER_OWNER' | 'OTHER_STORE' | 'NO_STORE_DATA' | 'ENDED', message, license? }
 *
 * Локально (scripts/dev-api-local.mjs, LICENSE_DEMO=1) — тестові номери без ДПС: 99000318202600001 (усе гаразд),
 * 99000318202600002 (каси магазину немає в ліцензії), 99000318202600003 (припинена), 99000318202600004 (чужий ФОП),
 * 99000318202600005 (інший магазин); інші — «не знайдено».
 */
import { ApiError } from './auth.js'
import { loadNetwork } from './db.js'
import { materialFromStored, signData } from './fiscal/signer.js'
import { loadKepForSigning, orgsOf } from './kep.js'

const CABINET = (process.env.DPS_CABINET_BASE || 'https://cabinet.tax.gov.ua').replace(/\/+$/, '')
const TIMEOUT_MS = 20_000
const LICENSE_NUMBER = /^\d{17}$/ // як у src/lib/licenses.js
const PAGES = 5 // останні ~50 вхідних документів
const DEMO = process.env.LICENSE_DEMO === '1' && process.env.NODE_ENV !== 'production'

const MAX_BODY = 2 * 1024 * 1024
const NO_UNIT = 'Спершу прив’яжіть магазин до місця торгівлі з ДПС: «Каса» магазину › «Цей магазин у податковій». Ліцензію звіряють з ним'
const cleanNumber = (value) => String(value ?? '').replace(/\s+/g, '')

/** Місце торгівлі магазину з ДПС (господарська одиниця, «Каса» магазину) — офіційна адреса й каси; немає — null. */
const unitOf = (network, storeId) => (network.prro?.source === 'dps' ? (network.prro.units ?? []).find((u) => u.storeId === storeId) : null) ?? null

/** Фіскальні номери відкритих ПРРО місця торгівлі. */
const unitPrros = (unit) => (unit?.registrars ?? []).filter((r) => !r.closed && r.fiscalNumber).map((r) => String(r.fiscalNumber))

/** Тестові витяги (LICENSE_DEMO): як віддав би кабінет ДПС організації магазину; перевірки — ті самі, що для справжніх. */
function demoExtract(unit, number) {
  const here = unitPrros(unit)
  const base = { number, address: unit?.address ?? '', from: '2025-03-12', ended: false, endedAt: null, holder: '' }
  if (number === '99000318202600001') return { ...base, kind: 'alcohol', prros: here.length ? here : ['4000123456'] }
  if (number === '99000318202600002') return { ...base, kind: 'tobacco', from: '2025-06-01', prros: ['4000999999'] }
  if (number === '99000318202600003') return { ...base, kind: 'alcohol', from: '2024-01-15', prros: here, ended: true, endedAt: '2026-10-01' }
  if (number === '99000318202600004') return { ...base, kind: 'alcohol', holder: '3000000001', prros: ['4000555555'] }
  if (number === '99000318202600005') return { ...base, kind: 'alcohol', address: '79000, м. Львів, пл. Ринок, буд. 1', prros: ['4000777777'] }
  return null
}

/** Адреса → слова без службових («м.», «вул.», «буд.», індекс…), щоб «м.Київ, вул. Соборна, буд. 12» = «Київ, Соборна 12». */
const SERVICE = new Set(['україна', 'м', 'місто', 'смт', 'с', 'село', 'селище', 'вул', 'вулиця', 'просп', 'проспект', 'пр', 'пров', 'провулок', 'бульв', 'бульвар', 'б', 'пл', 'площа', 'буд', 'будинок', 'д', 'обл', 'область', 'р', 'н', 'район', 'кв', 'приміщення', 'прим', 'нежитлове', 'шосе', 'узвіз', 'майдан', 'набережна', 'наб'])
export function addressWords(address) {
  return String(address ?? '')
    .toLowerCase()
    .replace(/[’'`ʼ]/g, '')
    .split(/[^0-9a-zа-яіїєґ]+/i)
    .filter((w) => w && !SERVICE.has(w) && !/^\d{5}$/.test(w))
}
/** Адреса магазину — це адреса з ліцензії: усі значущі слова адреси магазину є в адресі ліцензії. */
export function sameAddress(storeAddress, licenseAddress) {
  const mine = addressWords(storeAddress)
  if (!mine.length) return false
  const theirs = new Set(addressWords(licenseAddress))
  return mine.every((w) => theirs.has(w))
}

/**
 * Перевірки перед додаванням (чия, якого магазину, чи діє) → відповідь для вікна «Нова ліцензія».
 * Магазин звіряємо лише з офіційним (власник 2026-12-10: «только официальные должны быть»): місцем торгівлі з ДПС, до якого
 * магазин прив’язано в «Касі», — його каси є в ліцензії або його адреса = адреса з ліцензії. Адресу, вписану в EBox руками, не беремо.
 * taxId — код організації, з чийого кабінету взято витяг (у демо — немає).
 */
export function verdict({ license, unit, taxId }) {
  if (!unit) return { found: false, reason: 'NO_UNIT', message: NO_UNIT }
  if (!license) return { found: false, reason: 'NOT_FOUND', message: 'У кабінеті ДПС вашого ФОП немає ліцензії з таким номером' }
  if (license.holder && license.holder !== taxId) {
    return { found: false, reason: 'OTHER_OWNER', message: 'Ліцензія видана іншому ФОП чи підприємству — додати її не можна' }
  }
  if (license.ended) {
    return { found: false, reason: 'ENDED', license, message: `Ліцензію припинено${license.endedAt ? ` з ${license.endedAt.split('-').reverse().join('.')}` : ''} — додати її не можна` }
  }
  const here = unitPrros(unit)
  const byKasa = here.length > 0 && (license.prros ?? []).some((n) => here.includes(String(n)))
  const byAddress = sameAddress(unit.address, license.address)
  if (byKasa || byAddress) return { found: true, license }
  return {
    found: false,
    reason: 'OTHER_STORE',
    license,
    message: `Ліцензія не від цього магазину${license.address ? `: місце торгівлі — ${license.address}` : ''}`,
  }
}

/** Запит до приватної частини кабінету ДПС: Authorization — код організації, підписаний її КЕП (з сертифікатом), base64. */
async function cabinet(path, auth, { text = false } = {}) {
  let res
  try {
    res = await fetch(`${CABINET}${path}`, { headers: { Authorization: auth, Accept: 'application/json', 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS) })
  } catch {
    throw new ApiError(502, 'Кабінет ДПС не відповідає. Спробуйте пізніше.', { code: 'DPS_ERROR' })
  }
  if (!res.ok) throw new ApiError(502, `Кабінет ДПС: помилка ${res.status}`, { code: 'DPS_ERROR' })
  // не більше 2 МБ: витяг — кілька кілобайт, більше — не те, що чекаємо (і не мучимо розбір)
  const body = await res.text()
  if (body.length > MAX_BODY) throw new ApiError(502, 'Кабінет ДПС віддав завеликий документ', { code: 'DPS_ERROR' })
  if (text) return body
  try {
    return JSON.parse(body)
  } catch {
    throw new ApiError(502, 'Кабінет ДПС відповів незрозуміло. Спробуйте пізніше.', { code: 'DPS_ERROR' })
  }
}

const KIND_WORDS = [
  ['cider', /сидр|перрі/i],
  ['liquids', /рідин/i],
  ['tobacco', /тютюн/i],
  ['alcohol', /алкогол/i],
]
const isoDate = (s) => {
  const m = String(s ?? '').match(/(\d{2})\.(\d{2})\.(\d{4})|(\d{4})-(\d{2})-(\d{2})/)
  if (!m) return ''
  return m[1] ? `${m[3]}-${m[2]}-${m[1]}` : `${m[4]}-${m[5]}-${m[6]}`
}
/** Значення тегу, у назві якого є одне зі слів (ADR, DAT_BEG…). */
function tagValue(xml, re) {
  for (const m of xml.matchAll(/<([A-Za-z_:][\w:.-]*)[^>]*>([^<]{1,400})<\/\1>/g)) if (re.test(m[1])) return m[2].trim()
  return ''
}

/** Терпимий розбір витягу: документ, де є цей номер → поля, які вдалося знайти. */
export function parseExtract(xml, number) {
  const text = String(xml ?? '')
  // номер — окремим числом (не шматком іншого номера чи дати)
  if (!new RegExp(`(?<!\\d)${number}(?!\\d)`).test(text)) return null
  const plain = text.replace(/<[^>]+>/g, ' ')
  const kind = KIND_WORDS.find(([, re]) => re.test(plain))?.[0] ?? null
  const prros = [...new Set(plain.match(/\b4\d{9}\b/g) ?? [])].filter((n) => n !== number)
  const from = isoDate(tagValue(text, /DAT.*(BEG|START|POCH)|BEGIN|START/i)) || isoDate(plain)
  const endedAt = isoDate(tagValue(text, /DAT.*(END|STOP|PRYP|ANUL)/i)) || null
  const address = tagValue(text, /ADR|ADDRESS/i)
  // код ліцензіата: тег з RNOKPP / EDRPOU / TIN / IPN (8 чи 10 цифр); немає — довіряємо тому, що витяг лежить у кабінеті організації
  const holder = (tagValue(text, /RNOKPP|EDRPOU|TIN|IPN|KOD_?PL|TAX_?ID/i).match(/^\d{8}$|^\d{10}$/) ?? [''])[0]
  return { number, kind, from, address, prros, ended: Boolean(endedAt), endedAt, holder }
}

async function dpsLookup(network, unit, number) {
  // витяг — з кабінету організації, якій належить місце торгівлі магазину
  const orgs = await orgsOf(network.ownerId)
  const taxId = unit.fopId ?? unit.tin ?? (orgs.length === 1 ? orgs[0].taxId : null)
  const kep = taxId ? await loadKepForSigning(`${network.ownerId}|${taxId}`) : null
  if (!kep) return { found: false, reason: 'NO_KEP', message: 'Додайте КЕП ФОП, на якого видано ліцензію, — без нього EBox не перевірить її в ДПС' }
  const material = materialFromStored(kep.material)
  const signed = await signData(material, new TextEncoder().encode(String(taxId)), { issuer: kep.info?.issuer })
  const auth = Buffer.from(signed).toString('base64')
  // вхідні документи → ті, що схожі на витяг з реєстру ліцензіатів, найновіші першими
  const docs = []
  for (let page = 0; page < PAGES; page++) {
    const data = await cabinet(`/ws/public_api/post/incoming?page=${page}`, auth)
    docs.push(...(data?.content ?? []))
    if (data?.last !== false) break
  }
  const extracts = docs.filter((d) => /витяг/i.test(d?.name ?? '') && /ліценз/i.test(d?.name ?? ''))
  for (const doc of extracts.slice(0, 10)) {
    const year = doc.periodYear ?? String(doc.dateIn ?? '').slice(0, 4)
    const xml = await cabinet(`/ws/public_api/incoming/${encodeURIComponent(year)}/${encodeURIComponent(doc.id)}/xml`, auth, { text: true }).catch(() => '')
    const license = parseExtract(xml, number)
    if (license) return verdict({ license, unit, taxId: String(taxId) })
  }
  return verdict({ license: null, unit })
}

export async function licenses({ user }, body) {
  if (body?.action !== 'lookup') throw new ApiError(400, 'Невідома дія', { code: 'BAD_ACTION' })
  const network = await loadNetwork(body.networkId)
  if (network.ownerId !== user.id) throw new ApiError(403, 'Ліцензії додає лише власник', { code: 'FORBIDDEN' })
  const store = (network.stores ?? []).find((s) => s.id === String(body.storeId ?? ''))
  if (!store) throw new ApiError(404, 'Магазин не знайдено', { code: 'NOT_FOUND' })
  const number = cleanNumber(body.number)
  // номер ліцензії з Єдиного реєстру ліцензіатів — рівно 17 цифр (код органу, вид, рік, порядковий: 26150318202600962)
  if (!LICENSE_NUMBER.test(number)) throw new ApiError(400, 'Номер ліцензії — 17 цифр', { code: 'BAD_NUMBER' })
  const unit = unitOf(network, store.id)
  if (!unit) return verdict({ unit })
  if (DEMO) return verdict({ license: demoExtract(unit, number), unit, taxId: '' })
  try {
    return await dpsLookup(network, unit, number)
  } catch (error) {
    // назовні — лише наші зрозумілі повідомлення (ApiError), не внутрішні помилки
    if (!(error instanceof ApiError)) console.error('licenses lookup', error)
    return { found: false, reason: 'DPS_ERROR', message: error instanceof ApiError ? error.message : 'Кабінет ДПС не відповів. Спробуйте пізніше.' }
  }
}
