/**
 * Організації акаунта (рішення власника 2026-12-01, як у Checkbox): ОДИН КЛЮЧ КЕП = ОДНА ОРГАНІЗАЦІЯ (ФОП чи юрособа).
 *
 * Правила:
 *   - організацій може бути кілька; організація — за РНОКПП / ЄДРПОУ з ключа: новий ключ того самого ФОП замінює старий;
 *   - ключ завантажує власник бізнесу разом із паролем (пароль перевіряє бібліотека ІІТ, lib/eusign.js) — далі його не
 *     треба вводити знову; організацію можна видалити;
 *   - дані організації (назва, коротка назва, тип платника, керівник, група ЄП, ПДВ) — з кабінету ДПС
 *     («Синхронізувати дані з ДПС», server/kep.js).
 *
 * Де лежить: на сервері EBox, зашифрований (server/kep.js); зміни й чеки підписує сервер, каси й касирів з ДПС бере теж
 * сервер (server/fops.js). На пристрої — лише відкриті дані організацій. Разова дія на пристрої (стара зміна, відкрита на
 * пристрої, — lib/dps.js) — ключ першої організації з сервера лише в пам’яті на 10 хв.
 */

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { inspectKeyWithPassword, SignError } from '@/lib/eusign'
import { describeCertificate, findCertificates, ownerCertificate } from '@/lib/x509'

// { [userId]: [{ taxId, info, payer }] } — відкриті дані організацій (з сервера)
const ORGS_KEY = 'ebox.kep.orgs'
// старий ключ на пристрої (до організацій) — читаємо лише щоб прибрати
const LEGACY_KEY = 'ebox.mock.kep'

/** Формати файлів ключа, які видають АЦСК (Key-6.dat, PFX/P12, JKS, ZS2, PK8). */
export const KEP_EXTENSIONS = ['.dat', '.pfx', '.p12', '.jks', '.zs2', '.pk8', '.key']
export const KEP_MAX_BYTES = 1024 * 1024
/** Файл сертифіката (якщо в ключі його немає): .cer / .crt / .der / .pem / .p7b. */
export const CERT_EXTENSIONS = ['.cer', '.crt', '.der', '.pem', '.p7b']

export class KepError extends Error {
  constructor(message, { code = 'UNKNOWN', field } = {}) {
    super(message)
    this.name = 'KepError'
    this.code = code
    this.field = field
  }
}

/* ---------- сховище і підписка ---------- */

function readRaw() {
  try {
    return localStorage.getItem(ORGS_KEY)
  } catch {
    return null
  }
}

function readAll() {
  try {
    return JSON.parse(readRaw() ?? '{}') ?? {}
  } catch {
    return {}
  }
}

const listeners = new Set()

function writeOrgs(userId, orgs) {
  try {
    localStorage.setItem(ORGS_KEY, JSON.stringify({ ...readAll(), [userId]: orgs }))
    localStorage.removeItem(LEGACY_KEY)
  } catch {
    // немає сховища — дані лишаться до перезапуску в пам’яті сервера; на екрані оновляться з наступним запитом
  }
  listeners.forEach((listener) => listener())
}

/** Підписка на зміни організацій та на зміну профілю. */
export function subscribe(listener) {
  listeners.add(listener)
  refreshKepInfo() // організації з сервера (додані на іншому пристрої)
  const unsubscribeAuth = subscribeAuth(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === ORGS_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    unsubscribeAuth()
    window.removeEventListener('storage', onStorage)
  }
}

const EMPTY = []
let cachedOrgsKey = null
let cachedOrgs = EMPTY

/** Організації активного профілю: [{ taxId, info, payer }] (той самий масив, поки дані не змінились). */
export function getOrgsSnapshot() {
  const userId = getCurrentUser()?.id ?? null
  const key = `${userId}|${readRaw()}`
  if (key !== cachedOrgsKey) {
    const list = userId ? readAll()[userId] : null
    cachedOrgs = Array.isArray(list) && list.length ? list : EMPTY
    cachedOrgsKey = key
  }
  return cachedOrgs
}

let cachedKeyOf = null
let cachedInfo = null

/**
 * Ключ першої організації — лише відкриті дані ({ owner, organization, taxId, issuer, validFrom, validTo, … }) або null:
 * «чи є ключ узагалі» (каса, «Отримати з ДПС»). Той самий об’єкт, поки дані не змінились.
 */
export function getKepSnapshot() {
  const orgs = getOrgsSnapshot()
  if (orgs !== cachedKeyOf) {
    cachedInfo = orgs[0] ? { ...orgs[0].info, taxId: orgs[0].taxId, onServer: true } : null
    cachedKeyOf = orgs
  }
  return cachedInfo
}

/* ---------- операції ---------- */

function requireUser() {
  const user = getCurrentUser()
  if (!user) throw new KepError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  return user
}

const serverRequest = (userId, path, body) => apiFetch(path, { token: getAccountToken(userId), body })

const refreshed = new Set()
/** Організації з сервера (додані на іншому пристрої видно й тут). Раз на запуск для кожного профілю; force — зараз. */
export function refreshKepInfo({ force = false } = {}) {
  const user = getCurrentUser()
  if (!user || (refreshed.has(user.id) && !force)) return Promise.resolve()
  refreshed.add(user.id)
  return serverRequest(user.id, '/api/kep/orgs')
    .then(({ orgs }) => writeOrgs(user.id, orgs ?? []))
    .catch(() => refreshed.delete(user.id)) // немає зв’язку — спробуємо наступного разу
}

/** Перевірити файл ключа (формат і розмір). Помилка — до поля file. */
export function validateKeyFile(file) {
  if (!KEP_EXTENSIONS.includes(extensionOf(file?.name))) {
    throw new KepError('Це не файл ключа. Підходять: Key-6.dat, .pfx, .p12, .jks, .zs2, .pk8', {
      code: 'TYPE',
      field: 'file',
    })
  }
  if (file.size === 0) throw new KepError('Файл порожній', { code: 'EMPTY', field: 'file' })
  if (file.size > KEP_MAX_BYTES) {
    throw new KepError('Файл завеликий — ключ КЕП важить до 1 МБ', { code: 'SIZE', field: 'file' })
  }
}

function extensionOf(name = '') {
  return name.includes('.') ? name.slice(name.lastIndexOf('.')).toLowerCase() : ''
}

/** Дані власника з сертифіката у файлі або null, якщо сертифіката в ньому немає. */
async function certificateInfo(file) {
  const certificates = findCertificates(new Uint8Array(await file.arrayBuffer()))
  return certificates.length > 0 ? describeCertificate(ownerCertificate(certificates)) : null
}

/**
 * Що видно з файлу ключа без пароля: дані власника (якщо сертифікат є у файлі) або null —
 * тоді сертифікат треба додати окремим файлом.
 */
export async function inspectKeyFile(file) {
  validateKeyFile(file)
  return certificateInfo(file)
}

/** Перевірити файл сертифіката і прочитати з нього дані власника. Помилка — до поля certFile. */
export async function inspectCertFile(file) {
  if (!CERT_EXTENSIONS.includes(extensionOf(file?.name))) {
    throw new KepError('Це не сертифікат. Підходять: .cer, .crt, .der, .pem, .p7b', {
      code: 'CERT_TYPE',
      field: 'certFile',
    })
  }
  if (file.size > KEP_MAX_BYTES) {
    throw new KepError('Файл завеликий', { code: 'CERT_SIZE', field: 'certFile' })
  }
  const info = await certificateInfo(file)
  if (!info) {
    throw new KepError('У файлі не знайдено сертифіката', { code: 'CERT_EMPTY', field: 'certFile' })
  }
  return info
}

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () =>
      reject(new KepError('Не вдалося прочитати файл ключа', { code: 'UNREADABLE', field: 'file' }))
    reader.readAsDataURL(file)
  })
}

const PUBLIC_KEYS = ['fileName', 'size', 'uploadedAt', 'owner', 'organization', 'taxId', 'issuer', 'validFrom', 'validTo', 'certFileName', 'encCertFileName']
const publicPart = (saved) => Object.fromEntries(PUBLIC_KEYS.map((k) => [k, saved?.[k] ?? null]))

/**
 * Додати організацію: файл ключа + пароль (+ сертифікат, якщо його немає у файлі). Ключ тієї самої організації (той самий
 * РНОКПП / ЄДРПОУ) замінює старий. → { taxId, info, payer }
 * @param {{ file: File, password: string, certFile?: File }} data
 */
export async function saveKepKey({ file, password, certFile }) {
  validateKeyFile(file)
  if (!password) {
    throw new KepError('Введіть пароль ключа', { code: 'PASSWORD_REQUIRED', field: 'password' })
  }
  const info = (await certificateInfo(file)) ?? (certFile ? await inspectCertFile(certFile) : null)

  // Справжня перевірка: бібліотека ІІТ відкриває ключ паролем (невірний пароль — помилка)
  // і повертає власника з сертифіката (ім’я, РНОКПП, центр КЕП).
  const keyBytes = new Uint8Array(await file.arrayBuffer())
  const certBytes = certFile ? [new Uint8Array(await certFile.arrayBuffer())] : []
  let checked
  try {
    checked = await inspectKeyWithPassword({ key: keyBytes, password, certificates: certBytes })
  } catch (error) {
    if (error instanceof SignError && error.code === 'PASSWORD') {
      throw new KepError(error.message, { code: 'BAD_PASSWORD', field: 'password' })
    }
    if (error instanceof SignError && error.code === 'NO_CERT') {
      throw new KepError(error.message, { code: 'NO_CERT', field: 'certFile' })
    }
    throw new KepError(error?.message || 'Не вдалося перевірити ключ', { code: 'CHECK_FAILED' })
  }

  const user = requireUser()
  const material = { data: await fileToDataUrl(file), password, certData: certFile ? await fileToDataUrl(certFile) : null }
  const record = {
    fileName: file.name,
    size: file.size,
    uploadedAt: new Date().toISOString(),
    certFileName: certFile?.name ?? null,
    ...(info ?? {}),
    // дані від бібліотеки точніші (зокрема РНОКПП із сертифіката) — вони головні
    owner: checked.owner ?? info?.owner ?? null,
    taxId: checked.taxId ?? info?.taxId ?? null,
    issuer: info?.issuer ?? checked.issuer ?? null,
  }
  if (!record.taxId) throw new KepError('У ключі немає РНОКПП чи ЄДРПОУ — додайте файл сертифіката', { code: 'NO_TIN', field: 'certFile' })
  let answer
  try {
    answer = await serverRequest(user.id, '/api/kep', { info: publicPart(record), material })
  } catch (error) {
    throw new KepError(error?.offline ? 'Немає інтернету — організацію додають, коли є зв’язок' : error?.message || 'Не вдалося зберегти ключ', { code: 'SAVE_FAILED', field: error?.field })
  }
  await refreshKepInfo({ force: true })
  return answer.org
}

/** Оновити дані організації з кабінету ДПС (назва, тип платника, керівник, група ЄП, ПДВ). → { taxId, info, payer } */
export async function syncKepOrg(taxId) {
  const user = requireUser()
  const { org } = await serverRequest(user.id, '/api/kep/sync', { taxId })
  await refreshKepInfo({ force: true })
  return org
}

/** Видалити організацію (ключ). */
export async function deleteKepKey(taxId) {
  const user = requireUser()
  try {
    await serverRequest(user.id, '/api/kep/delete', { taxId })
  } catch (error) {
    throw new KepError(error?.offline ? 'Немає інтернету — ключ на сервері зараз не видалити' : error?.message || 'Не вдалося видалити ключ', { code: 'DELETE_FAILED' })
  }
  transient = null
  writeOrgs(user.id, getOrgsSnapshot().filter((o) => o.taxId !== taxId))
}

/* ---------- ключ на пристрої на одну дію (старі зміни, відкриті на пристрої) ---------- */

let transient = null // { userId, material, until } — ключ першої організації з сервера на одну дію (не на диску)

/** Ключ для підпису на пристрої: щойно взятий із сервера → із сервера зараз. Немає — KepError NO_KEY. */
export async function obtainKepMaterial() {
  const user = requireUser()
  if (transient?.userId === user.id && transient.until > Date.now()) return materialOf(transient.material)
  let answer
  try {
    answer = await serverRequest(user.id, '/api/kep')
  } catch (error) {
    throw new KepError(error?.offline ? 'Немає інтернету — ключ КЕП береться з сервера EBox. Підключіться й спробуйте ще раз.' : error?.message || 'Не вдалося отримати ключ КЕП із сервера', { code: 'NO_KEY' })
  }
  if (!answer?.material) throw new KepError('Спершу додайте організацію (ключ КЕП) у налаштуваннях акаунта', { code: 'NO_KEY' })
  transient = { userId: user.id, material: answer.material, until: Date.now() + 10 * 60 * 1000 }
  return materialOf(answer.material)
}

/** Ключ, щойно взятий із сервера (ще діє), або null. */
export function getKepMaterial() {
  const user = getCurrentUser()
  return user && transient?.userId === user.id && transient.until > Date.now() ? materialOf(transient.material) : null
}

/** Зміну закрито: ключ із пам’яті геть. */
export function releaseKepMaterial() {
  transient = null
}

const fromDataUrl = (url) => Uint8Array.from(atob(url.split(',')[1] ?? ''), (c) => c.charCodeAt(0))

const materialOf = (saved) => ({
  key: fromDataUrl(saved.data),
  password: saved.password,
  certificates: saved.certData ? [fromDataUrl(saved.certData)] : [],
})

let cachedDirectoryOf = null
let cachedDirectory = {}

/**
 * Відкриті дані ключів активного профілю для зв’язку касира ДПС з людиною за РНОКПП:
 * { [userId]: { owner, taxId, taxIds } } (taxIds — коди всіх його організацій). Ключі інших людей лише на сервері.
 */
export function getKepDirectorySnapshot() {
  const orgs = getOrgsSnapshot()
  if (orgs !== cachedDirectoryOf) {
    const userId = getCurrentUser()?.id
    cachedDirectory = userId && orgs.length ? { [userId]: { owner: orgs[0].info?.owner ?? null, taxId: orgs[0].taxId, taxIds: orgs.map((o) => o.taxId), issuer: orgs[0].info?.issuer ?? null } } : {}
    cachedDirectoryOf = orgs
  }
  return cachedDirectory
}
