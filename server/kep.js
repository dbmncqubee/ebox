/**
 * Організації власника на сервері EBox (рішення власника 2026-12-01, як у Checkbox): ОДИН КЛЮЧ КЕП = ОДНА ОРГАНІЗАЦІЯ
 * (ФОП чи юрособа). Організація — за РНОКПП / ЄДРПОУ з ключа: новий ключ того самого ФОП замінює старий (прив’язки кас
 * лишаються). Файл ключа, сертифікат і пароль — у таблиці kep_orgs ЗАШИФРОВАНИМИ (AES-256-GCM, ключ шифрування — змінна
 * середовища KEP_SECRET, у базі його немає; дані прив’язані до акаунта — інший акаунт їх не розшифрує). Додає ключі лише
 * власник бізнесу (не акаунт працівника). Зміни й чеки підписує сервер (server/cash.js), каси й касирів з ДПС бере теж
 * сервер (server/fops.js). Ключ лише ЗАВАНТАЖУЄТЬСЯ: назад (файл і пароль) сервер не віддає нікому, навіть власнику
 * (власник 2026-12-06: «ключ загрузить только можно, выгрузить нельзя … работает с сервера»).
 * Без KEP_SECRET сховище вимкнене (503).
 *
 * GET  /api/kep/orgs                     → { orgs: [{ taxId, info, payer }], storage }
 * POST /api/kep { info, material }       → { org } — додати організацію (або замінити ключ тієї самої)
 * POST /api/kep/sync { taxId }           → { org } — оновити дані з кабінету ДПС (назва, тип, керівник, група, ПДВ)
 * POST /api/kep/delete { taxId }         → { ok }
 * GET  /api/kep/info                     → { info, storage } — перша організація (старі версії програми)
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { payerCardOfKey } from './payer-card.js'
import { certsFromCa, inspectKey, materialFromStored } from './fiscal/signer.js'
import { pendingRequests } from './cashier-keys.js'
import { describeCertificate, findCertificates, ownerCertificate } from '../src/lib/x509.js'

const SECRET = process.env.KEP_SECRET || ''
const KEY = SECRET ? createHash('sha256').update(`ebox-kep:${SECRET}`).digest() : null
const MAX_KEY_CHARS = 2 * 1024 * 1024 // data-URL ключа (файл до 1 МБ) + сертифікат
const MAX_ORGS = 20

export const kepStorageReady = Boolean(KEY)

function requireStorage() {
  if (!KEY) throw new ApiError(503, 'Сховище ключів КЕП на сервері не налаштоване', { code: 'KEP_STORAGE_OFF' })
}

function seal(userId, value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', KEY, iv)
  cipher.setAAD(Buffer.from(userId))
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}

function open(userId, text) {
  const raw = Buffer.from(text, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', KEY, raw.subarray(0, 12))
  decipher.setAAD(Buffer.from(userId))
  decipher.setAuthTag(raw.subarray(12, 28))
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'))
}

const openOrThrow = (userId, secret) => {
  try {
    return open(userId, secret)
  } catch {
    throw new ApiError(500, 'Ключ на сервері не вдалося розшифрувати — завантажте його ще раз', { code: 'KEP_BROKEN' })
  }
}

/** Відкриті дані ключа (власник, РНОКПП, центр, термін) — без файлу й пароля. */
const PUBLIC_FIELDS = ['fileName', 'size', 'uploadedAt', 'owner', 'organization', 'taxId', 'issuer', 'validFrom', 'validTo', 'certFileName', 'encCertFileName']
const publicOf = (info) => Object.fromEntries(PUBLIC_FIELDS.map((k) => [k, info?.[k] ?? null]))
const orgOf = (row) => ({ taxId: row.tax_id, info: row.info ?? {}, payer: row.payer ?? null })
const cleanTax = (value) => String(value ?? '').trim()

/** Організації людини (нові — останніми). */
export async function orgsOf(userId) {
  const { rows } = await pool.query('SELECT tax_id, info, payer FROM kep_orgs WHERE user_id = $1 ORDER BY created_at, tax_id', [userId])
  return rows.map(orgOf)
}

/** GET /api/kep/orgs */
export async function kepOrgs(who) {
  return { orgs: await orgsOf(who.user.id), storage: kepStorageReady }
}

/**
 * GET /api/kep/people?networkId= — лише власнику: свої ключі касирів, які завантажили працівники мережі (власник 2026-12-10).
 * → { people: [{ userId, taxId, owner, validTo }] } — без файлів і паролів.
 */
export async function kepPeople(who, url) {
  const network = await loadNetwork(url.searchParams.get('networkId'))
  if (!network || network.ownerId !== who.user.id) throw new ApiError(403, 'Лише власник мережі', { code: 'FORBIDDEN' })
  const ids = (network.memberIds ?? []).map(String)
  if (!ids.length) return { people: [], requests: {} }
  const { rows } = await pool.query('SELECT user_id, tax_id, info FROM kep_orgs WHERE user_id = ANY($1) ORDER BY created_at', [ids])
  return {
    people: rows.map((r) => ({ userId: r.user_id, taxId: r.tax_id, owner: r.info?.owner ?? null, validTo: r.info?.validTo ?? null, issuer: r.info?.issuer ?? null })),
    requests: await pendingRequests(network.id),
  }
}

/** GET /api/kep/info — перша організація (старі версії програми). */
export async function kepInfo(who) {
  const [first] = await orgsOf(who.user.id)
  return { info: first?.info ?? null, storage: kepStorageReady }
}

async function rowOf(userId, taxId = null) {
  const { rows } = taxId
    ? await pool.query('SELECT tax_id, info, secret FROM kep_orgs WHERE user_id = $1 AND tax_id = $2', [userId, cleanTax(taxId)])
    : await pool.query('SELECT tax_id, info, secret FROM kep_orgs WHERE user_id = $1 ORDER BY created_at, tax_id LIMIT 1', [userId])
  return rows[0] ?? null
}

/**
 * Ключ для підпису НА СЕРВЕРІ: { info, material } або null. ref — 'userId' (перша організація людини; старі зміни) чи
 * 'userId|taxId' (організація магазину). Лише всередині сервера — назовні не віддається; material живе в пам’яті на час підпису.
 */
export async function loadKepForSigning(ref) {
  requireStorage()
  const [userId, taxId = null] = String(ref ?? '').split('|')
  const row = await rowOf(userId, taxId)
  if (!row) return null
  return { info: row.info, material: openOrThrow(userId, row.secret) }
}

/** Дані організації з кабінету ДПС (назва, тип платника, керівник, група, ПДВ); кабінет не відповів — error. */
async function payerOf(info, material) {
  try {
    const card = await payerCardOfKey({ info, material })
    return { ...card, at: new Date().toISOString(), error: null }
  } catch (error) {
    return { at: new Date().toISOString(), error: error?.message ?? 'Кабінет ДПС не відповів' }
  }
}

async function savePayer(userId, taxId, payer) {
  const { rows } = await pool.query(
    "UPDATE kep_orgs SET payer = COALESCE(payer, '{}'::jsonb) || $3 WHERE user_id = $1 AND tax_id = $2 RETURNING tax_id, info, payer",
    [userId, taxId, JSON.stringify(payer.error ? { at: payer.at, error: payer.error } : payer)]
  )
  return rows[0] ? orgOf(rows[0]) : null
}

// перевірки з підробленою ДПС на цьому комп’ютері (scripts/*selftest*): ключі там не справжні
const FAKE_KEYS_FOR_TEST = process.env.FISCAL_UNSIGNED_FOR_TEST === '1' && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.env.DPS_FS_BASE ?? '')

/**
 * РНОКПП / ЄДРПОУ — із самого ключа (сервер відкриває його паролем), а якщо в ключі коду немає — із сертифіката, що прийшов
 * разом із ним (аудит 2026-12-08): раніше код брали з даних, які надіслав пристрій, і ключ можна було записати на чужий код.
 */
/** Чий ключ — з самого ключа й сертифіката (не з того, що надіслав браузер): { taxId, owner }. */
async function ownerOfKey(material) {
  let opened
  try {
    opened = await inspectKey(materialFromStored(material))
  } catch (error) {
    throw new ApiError(400, error?.message || 'Ключ не відкрився — перевірте пароль', { code: 'BAD_KEY', field: 'password' })
  }
  if (opened?.taxId) return { taxId: opened.taxId, owner: opened.owner ?? null }
  const files = [material.data, material.certData, material.encCertData].filter(Boolean)
  const certs = files.flatMap((text) => findCertificates(new Uint8Array(Buffer.from(String(text).replace(/^data:[^,]*,/, ''), 'base64'))))
  const cert = certs.length ? describeCertificate(ownerCertificate(certs)) : null
  return { taxId: cert?.taxId ?? null, owner: cert?.owner ?? null }
}

/** Слова імені без регістру й різних апострофів: «Мар’яна» = «МАР'ЯНА». */
const nameWords = (text) =>
  String(text ?? '')
    .toLocaleLowerCase('uk')
    .replace(/[’ʼ`´‘]/g, "'")
    .split(/[^\p{L}']+/u)
    .filter(Boolean)

/**
 * Ключ касира саме цієї людини (власник 2026-12-10: посилання могли переслати чи перехопити — чужий ключ не приймаємо):
 * у ПІБ сертифіката мають бути прізвище й ім’я з профілю EBox (по батькові — якщо є в обох).
 */
function sameName(owner, profile) {
  const words = new Set(nameWords(owner))
  const need = [profile?.lastName, profile?.firstName].flatMap(nameWords)
  if (!need.length || !need.every((w) => words.has(w))) return false
  const middle = nameWords(profile?.middleName)
  return !middle.length || words.size < 3 || middle.every((w) => words.has(w))
}

/**
 * Чий ключ видаляє власник: { userId } людини мережі networkId (лише власник мережі) або null (свій — організацію).
 * Ключ касира завантажує сам касир за запитом власника (server/cashier-keys.js), власник може лише видалити його.
 */
async function memberTarget(who, body) {
  if (!body?.forUserId) return null
  const network = await loadNetwork(body.networkId).catch(() => null)
  const userId = String(body.forUserId)
  if (!network || network.ownerId !== who.user.id || !(network.memberIds ?? []).map(String).includes(userId)) {
    throw new ApiError(403, 'Ключ касира працівника видаляє лише власник мережі', { code: 'FORBIDDEN' })
  }
  return { userId }
}

// центри КЕП (той самий список, що в бібліотеки ІІТ) — «Хто видав ключ» у формі ключа
const CA_LIST = (() => {
  for (const dir of ['dist', 'public']) {
    try {
      return JSON.parse(readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', dir, 'eusign', 'CAs.json'), 'utf8'))
    } catch {
      // немає в цій папці — наступна
    }
  }
  return []
})()
const caNamed = (name) => (name ? (CA_LIST.find((ca) => (ca.issuerCNs ?? []).includes(String(name))) ?? null) : null)
const toDataUrl = (bytes) => `data:application/pkcs7-mime;base64,${Buffer.from(bytes).toString('base64')}`

/**
 * Сертифікат ключа, у якому його немає (Key-6.dat тощо), — із центру, що видав ключ (власник 2026-12-10: спершу «хто надає
 * послуги», потім ключ і пароль, без окремого поля сертифіката). Ключ уже має сертифікат — нічого не робимо.
 * → material (з certData з центру, якщо знадобився) і cert — дані власника з нього.
 */
async function withCaCertificate(material, caName) {
  if (FAKE_KEYS_FOR_TEST || material.certData) return { material, cert: null }
  try {
    const opened = await inspectKey(materialFromStored(material))
    if (opened?.taxId) return { material, cert: null }
  } catch (error) {
    if (error?.code !== 'NO_CERT') throw new ApiError(400, error?.message || 'Ключ не відкрився — перевірте пароль', { code: 'BAD_KEY', field: 'password' })
  }
  const ca = caNamed(caName)
  if (!ca?.cmpAddress) throw new ApiError(400, 'У ключі немає сертифіката — оберіть центр, що видав ключ', { code: 'NO_CERT', field: 'ca' })
  let bytes
  try {
    bytes = await certsFromCa(materialFromStored(material), ca.cmpAddress)
  } catch (error) {
    if (error?.code === 'PASSWORD') throw new ApiError(400, error.message, { code: 'BAD_KEY', field: 'password' })
    throw new ApiError(400, `${ca.issuerCNs[0]} не знайшов сертифіката цього ключа — перевірте, хто видав ключ`, { code: 'CA_NOT_FOUND', field: 'ca' })
  }
  const certs = findCertificates(new Uint8Array(bytes ?? []))
  if (!certs.length) throw new ApiError(400, `${ca.issuerCNs[0]} не знайшов сертифіката цього ключа — перевірте, хто видав ключ`, { code: 'CA_NOT_FOUND', field: 'ca' })
  return { material: { ...material, certData: toDataUrl(bytes) }, cert: describeCertificate(ownerCertificate(certs)) }
}

/** POST /api/kep { info, material, ca } — додати організацію (ключ із РНОКПП / ЄДРПОУ) або замінити ключ тієї самої. */
export async function kepSave(who, body) {
  // організації додає лише власник бізнесу (рішення власника 2026-12-01)
  if (who.user.staff_of) throw new ApiError(403, 'Ключ КЕП завантажує лише власник', { code: 'FORBIDDEN' })
  return storeKey(who.user.id, body, false)
}

/**
 * Ключ касира працівника — завантажує САМ касир (за законом ключ нікому не передають) за запитом власника:
 * server/cashier-keys.js (посилання з листа чи «Ключ касира» в його налаштуваннях). Один на людину — новий замінює старий.
 */
export async function saveCashierKey(userId, body) {
  const profile = (await pool.query('SELECT profile FROM users WHERE id = $1', [userId])).rows[0]?.profile ?? {}
  return storeKey(userId, body, true, profile)
}

async function storeKey(userId, body, staff, profile = null) {
  requireStorage()
  const given = body?.material
  if (!given?.data || typeof given.data !== 'string' || typeof given.password !== 'string') {
    throw new ApiError(400, 'Немає файлу ключа або пароля')
  }
  if (given.data.length + String(given.certData ?? '').length + String(given.encCertData ?? '').length > MAX_KEY_CHARS) throw new ApiError(413, 'Завеликий ключ')
  const { material, cert } = await withCaCertificate(given, body?.ca)
  const sent = { ...publicOf(body.info), ...(cert ? Object.fromEntries(Object.entries(cert).filter(([, v]) => v)) : {}) }
  const read = FAKE_KEYS_FOR_TEST ? { taxId: sent.taxId, owner: sent.owner } : await ownerOfKey(material)
  const taxId = cleanTax(read.taxId)
  // ім’я власника ключа — з самого ключа (у браузера могли підмінити)
  if (read.owner) sent.owner = read.owner
  if (!FAKE_KEYS_FOR_TEST && sent.taxId && cleanTax(sent.taxId) !== taxId) {
    throw new ApiError(400, 'Код у ключі не збігається з кодом сертифіката — додайте сертифікат саме цього ключа', { code: 'TIN_MISMATCH', field: 'certFile' })
  }
  const info = { ...sent, taxId }
  if (!/^\d{8,10}$/.test(taxId)) throw new ApiError(400, 'У ключі немає РНОКПП чи ЄДРПОУ — додайте файл сертифіката', { code: 'NO_TIN', field: 'certFile' })
  if (staff && !/^\d{10}$/.test(taxId)) throw new ApiError(400, 'Це ключ організації — потрібен особистий ключ касира (з РНОКПП)', { code: 'NOT_PERSONAL' })
  if (staff && profile && !sameName(read.owner, profile)) {
    const who = [profile.lastName, profile.firstName, profile.middleName].filter(Boolean).join(' ')
    throw new ApiError(
      400,
      read.owner
        ? `Це ключ «${String(read.owner).slice(0, 80)}», а запит — для «${who}». Додайте свій ключ касира. ПІБ в EBox з помилкою — попросіть власника виправити.`
        : 'Не вдалося прочитати ПІБ із ключа — додайте свій ключ касира',
      { code: 'NAME_MISMATCH' }
    )
  }
  // працівник: один ключ касира — новий замінює попередній
  if (staff) await pool.query('DELETE FROM kep_orgs WHERE user_id = $1 AND tax_id <> $2', [userId, taxId])
  const count = (await pool.query('SELECT count(*)::int AS n FROM kep_orgs WHERE user_id = $1 AND tax_id <> $2', [userId, taxId])).rows[0].n
  if (count >= MAX_ORGS) throw new ApiError(409, `Не більше ${MAX_ORGS} організацій`, { code: 'TOO_MANY' })
  const secret = seal(userId, { data: material.data, password: material.password, certData: material.certData ?? null, encCertData: material.encCertData ?? null })
  const before = await rowOf(userId, taxId)
  await pool.query(
    `INSERT INTO kep_orgs (user_id, tax_id, info, secret, updated_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id, tax_id) DO UPDATE SET info = EXCLUDED.info, secret = EXCLUDED.secret, updated_at = now()`,
    [userId, taxId, info, secret]
  )
  // ключ касира — без картки платника з кабінету ДПС (це не організація)
  if (staff) return { org: orgOf((await pool.query('SELECT tax_id, info, payer FROM kep_orgs WHERE user_id = $1 AND tax_id = $2', [userId, taxId])).rows[0]) }
  // одразу — дані з кабінету ДПС (не відповів — картка покаже з ключа, «Синхронізувати» пізніше)
  return { org: await savePayer(userId, taxId, await payerOf(info, material)) }
}

/** POST /api/kep/sync { taxId } — оновити дані організації з кабінету ДПС. */
export async function kepSync(who, body) {
  requireStorage()
  const row = await rowOf(who.user.id, cleanTax(body?.taxId))
  if (!row) throw new ApiError(404, 'Організацію не знайдено', { code: 'NOT_FOUND' })
  const payer = await payerOf(row.info, openOrThrow(who.user.id, row.secret))
  return { org: await savePayer(who.user.id, row.tax_id, payer) }
}

/** POST /api/kep/delete { taxId[, networkId, forUserId] } — видалити організацію (без taxId — першу, старі версії програми) чи ключ касира працівника. */
export async function kepDelete(who, body) {
  if (who.user.staff_of) throw new ApiError(403, 'Ключ КЕП видаляє лише власник', { code: 'FORBIDDEN' })
  const userId = (await memberTarget(who, body))?.userId ?? who.user.id
  const row = await rowOf(userId, cleanTax(body?.taxId) || null)
  if (!row) return { ok: true }
  // зміни, які підписує цей ключ, — спершу закрити (Z-звіт): без ключа їх не закрити, і каса стане (власник 2026-12-12).
  // cash.js імпортує kep.js — тому тут динамічно
  const { closeShiftsSignedBy } = await import('./cash.js')
  const networks = (await pool.query("SELECT id FROM records WHERE collection = 'networks' AND NOT deleted AND (data->>'ownerId' = $1 OR data->'memberIds' ? $1)", [userId])).rows
  for (const n of networks) await closeShiftsSignedBy(n.id, who.user, { userId, taxId: row.tax_id })
  await pool.query('DELETE FROM kep_orgs WHERE user_id = $1 AND tax_id = $2', [userId, row.tax_id])
  return { ok: true, taxId: row.tax_id }
}
