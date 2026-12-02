/**
 * Організації власника на сервері EBox (рішення власника 2026-12-01, як у Checkbox): ОДИН КЛЮЧ КЕП = ОДНА ОРГАНІЗАЦІЯ
 * (ФОП чи юрособа). Організація — за РНОКПП / ЄДРПОУ з ключа: новий ключ того самого ФОП замінює старий (прив’язки кас
 * лишаються). Файл ключа, сертифікат і пароль — у таблиці kep_orgs ЗАШИФРОВАНИМИ (AES-256-GCM, ключ шифрування — змінна
 * середовища KEP_SECRET, у базі його немає; дані прив’язані до акаунта — інший акаунт їх не розшифрує). Додає ключі лише
 * власник бізнесу (не акаунт працівника). Зміни й чеки підписує сервер (server/cash.js), каси й касирів з ДПС бере теж
 * сервер (server/fops.js); пристрій бере ключ лише для старих змін, відкритих на пристрої (lib/kep.js, lib/dps.js).
 * Без KEP_SECRET сховище вимкнене (503).
 *
 * GET  /api/kep/orgs                     → { orgs: [{ taxId, info, payer }], storage }
 * POST /api/kep { info, material }       → { org } — додати організацію (або замінити ключ тієї самої)
 * POST /api/kep/sync { taxId }           → { org } — оновити дані з кабінету ДПС (назва, тип, керівник, група, ПДВ)
 * POST /api/kep/delete { taxId }         → { ok }
 * GET  /api/kep?taxId=                   → { info, material } — лише власнику (старі зміни на пристрої); без taxId — перша
 * GET  /api/kep/info                     → { info, storage } — перша організація (старі версії програми)
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

import { ApiError } from './auth.js'
import { pool } from './db.js'
import { payerCardOfKey } from './payer-card.js'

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

/** GET /api/kep?taxId= → { info, material } — лише власнику ключа (старі зміни на пристрої). */
export async function kepGet(who, url) {
  requireStorage()
  const row = await rowOf(who.user.id, url?.searchParams?.get('taxId') || null)
  if (!row) return { info: null, material: null }
  return { info: row.info, material: openOrThrow(who.user.id, row.secret) }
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

/** POST /api/kep { info, material } — додати організацію (ключ із РНОКПП / ЄДРПОУ) або замінити ключ тієї самої. */
export async function kepSave(who, body) {
  // ключ КЕП додає лише власник бізнесу (рішення власника 2026-12-01); працівник продає від імені організації власника
  if (who.user.staff_of) throw new ApiError(403, 'Ключ КЕП завантажує лише власник', { code: 'FORBIDDEN' })
  requireStorage()
  const material = body?.material
  if (!material?.data || typeof material.data !== 'string' || typeof material.password !== 'string') {
    throw new ApiError(400, 'Немає файлу ключа або пароля')
  }
  if (material.data.length + String(material.certData ?? '').length + String(material.encCertData ?? '').length > MAX_KEY_CHARS) throw new ApiError(413, 'Завеликий ключ')
  const info = publicOf(body.info)
  const taxId = cleanTax(info.taxId)
  if (!/^\d{8,10}$/.test(taxId)) throw new ApiError(400, 'У ключі немає РНОКПП чи ЄДРПОУ — додайте файл сертифіката', { code: 'NO_TIN', field: 'certFile' })
  const userId = who.user.id
  const count = (await pool.query('SELECT count(*)::int AS n FROM kep_orgs WHERE user_id = $1 AND tax_id <> $2', [userId, taxId])).rows[0].n
  if (count >= MAX_ORGS) throw new ApiError(409, `Не більше ${MAX_ORGS} організацій`, { code: 'TOO_MANY' })
  const secret = seal(userId, { data: material.data, password: material.password, certData: material.certData ?? null, encCertData: material.encCertData ?? null })
  const before = await rowOf(userId, taxId)
  await pool.query(
    `INSERT INTO kep_orgs (user_id, tax_id, info, secret, updated_at) VALUES ($1, $2, $3, $4, now())
     ON CONFLICT (user_id, tax_id) DO UPDATE SET info = EXCLUDED.info, secret = EXCLUDED.secret, updated_at = now()`,
    [userId, taxId, info, secret]
  )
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

/** POST /api/kep/delete { taxId } — видалити організацію (без taxId — першу, старі версії програми). */
export async function kepDelete(who, body) {
  const row = await rowOf(who.user.id, cleanTax(body?.taxId) || null)
  if (!row) return { ok: true }
  await pool.query('DELETE FROM kep_orgs WHERE user_id = $1 AND tax_id = $2', [who.user.id, row.tax_id])
  return { ok: true, taxId: row.tax_id }
}
