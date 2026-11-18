/**
 * Ключ КЕП акаунта на сервері EBox (як у хмарних ПРРО): файл ключа, сертифікат і пароль — у таблиці
 * kep_keys ЗАШИФРОВАНИМИ (AES-256-GCM, ключ шифрування — змінна середовища KEP_SECRET, у базі його
 * немає; дані прив’язані до акаунта — інший акаунт їх не розшифрує). Віддається лише власнику ключа
 * (його вхід): зміни й чеки підписує сервер (server/cash.js); пристрій бере ключ лише на час команди ДПС
 * (lib/kep.js, lib/dps.js — напр. список кас). Без KEP_SECRET сховище вимкнене (503) — тоді в касира немає
 * ключа на сервері й продавати не можна.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto'

import { ApiError } from './auth.js'
import { pool } from './db.js'

const SECRET = process.env.KEP_SECRET || ''
const KEY = SECRET ? createHash('sha256').update(`ebox-kep:${SECRET}`).digest() : null
const MAX_KEY_CHARS = 2 * 1024 * 1024 // data-URL ключа (файл до 1 МБ) + сертифікат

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

/** Відкриті дані ключа (власник, РНОКПП, центр, термін) — без файлу й пароля. */
const PUBLIC_FIELDS = ['fileName', 'size', 'uploadedAt', 'owner', 'organization', 'taxId', 'issuer', 'validFrom', 'validTo', 'certFileName', 'encCertFileName']
const publicOf = (info) => Object.fromEntries(PUBLIC_FIELDS.map((k) => [k, info?.[k] ?? null]))

/** GET /api/kep/info → { info | null, storage } */
export async function kepInfo(who) {
  const { rows } = await pool.query('SELECT info FROM kep_keys WHERE user_id = $1', [who.user.id])
  return { info: rows[0]?.info ?? null, storage: kepStorageReady }
}

/** GET /api/kep → { info, material: { data, password, certData } } — лише власнику ключа. */
export async function kepGet(who) {
  requireStorage()
  const { rows } = await pool.query('SELECT info, secret FROM kep_keys WHERE user_id = $1', [who.user.id])
  if (!rows[0]) return { info: null, material: null }
  let material
  try {
    material = open(who.user.id, rows[0].secret)
  } catch {
    throw new ApiError(500, 'Ключ на сервері не вдалося розшифрувати — завантажте його ще раз', { code: 'KEP_BROKEN' })
  }
  return { info: rows[0].info, material }
}

/**
 * Ключ акаунта для підпису НА СЕРВЕРІ (каса на сервері, NETWORKS-PLAN.md): { info, material } або null.
 * Лише всередині сервера — назовні не віддається; material живе в пам'яті на час підпису.
 */
export async function loadKepForSigning(userId) {
  requireStorage()
  const { rows } = await pool.query('SELECT info, secret FROM kep_keys WHERE user_id = $1', [userId])
  if (!rows[0]) return null
  try {
    return { info: rows[0].info, material: open(userId, rows[0].secret) }
  } catch {
    throw new ApiError(500, 'Ключ на сервері не вдалося розшифрувати — завантажте його ще раз', { code: 'KEP_BROKEN' })
  }
}

/** POST /api/kep { info, material } — зберегти (замінити) ключ акаунта. */
export async function kepSave(who, body) {
  requireStorage()
  const material = body?.material
  if (!material?.data || typeof material.data !== 'string' || typeof material.password !== 'string') {
    throw new ApiError(400, 'Немає файлу ключа або пароля')
  }
  if (material.data.length + String(material.certData ?? '').length + String(material.encCertData ?? '').length > MAX_KEY_CHARS) throw new ApiError(413, 'Завеликий ключ')
  const info = publicOf(body.info)
  const secret = seal(who.user.id, { data: material.data, password: material.password, certData: material.certData ?? null, encCertData: material.encCertData ?? null })
  const before = await pool.query('SELECT info FROM kep_keys WHERE user_id = $1', [who.user.id])
  await pool.query(
    `INSERT INTO kep_keys (user_id, info, secret, updated_at) VALUES ($1, $2, $3, now())
     ON CONFLICT (user_id) DO UPDATE SET info = EXCLUDED.info, secret = EXCLUDED.secret, updated_at = now()`,
    [who.user.id, info, secret]
  )
  await forgetDpsData([before.rows[0]?.info?.taxId, info.taxId])
  return { info }
}

/**
 * Ключ замінили або видалили — усе, що взято з ДПС старим ключем (Z-звіти кас у dps_zreps), забуваємо:
 * звіти й декларація беруть дані з ДПС заново вже новим ключем.
 */
async function forgetDpsData(taxIds) {
  const tins = [...new Set(taxIds.map((t) => String(t ?? '').trim()).filter((t) => /^\d{8,10}$/.test(t)))]
  if (!tins.length) return
  await pool.query('DELETE FROM dps_zreps WHERE tin = ANY($1::text[])', [tins])
  await pool.query('DELETE FROM dps_shift_months WHERE tin = ANY($1::text[])', [tins])
}

/** POST /api/kep/delete — видалити ключ акаунта з сервера. */
export async function kepDelete(who) {
  const { rows } = await pool.query('DELETE FROM kep_keys WHERE user_id = $1 RETURNING info', [who.user.id])
  await forgetDpsData([rows[0]?.info?.taxId])
  return { ok: true }
}

/**
 * POST /api/kep/enc-cert { certData, certFileName } — додати до наявного ключа сертифікат шифрування
 * (потрібен для звітності до ДПС, якщо його немає у файлі ключа). certData: null — прибрати.
 */
export async function kepEncCert(who, body) {
  requireStorage()
  const stored = await loadKepForSigning(who.user.id)
  if (!stored) throw new ApiError(404, 'Спершу завантажте ключ КЕП')
  const certData = body?.certData ?? null
  if (certData !== null && (typeof certData !== 'string' || !certData.startsWith('data:') || certData.length > 64 * 1024)) {
    throw new ApiError(400, 'Це не файл сертифіката')
  }
  const info = { ...stored.info, encCertFileName: certData ? String(body?.certFileName ?? 'сертифікат шифрування').slice(0, 200) : null }
  const secret = seal(who.user.id, { ...stored.material, encCertData: certData })
  await pool.query('UPDATE kep_keys SET info = $2, secret = $3, updated_at = now() WHERE user_id = $1', [who.user.id, publicOf(info), secret])
  return { info: publicOf(info) }
}
