/**
 * Ключ КЕП (кваліфікований електронний підпис) акаунта.
 *
 * Правила:
 *   - в акаунта не більше одного ключа: новий ключ замінює попередній;
 *   - ключ завантажують один раз разом із паролем — далі його не треба вводити знову;
 *   - ключ можна видалити або замінити іншим.
 *
 * Де лежить (як у хмарних ПРРО): на сервері EBox, зашифрований (server/kep.js). На пристрої —
 * лише відкриті дані (власник, РНОКПП, центр, термін) і, НА ЧАС ВІДКРИТОЇ ЗМІНИ, сам ключ: його
 * беремо з сервера під час відкриття (або перенесення) зміни — щоб підписувати й без інтернету — і
 * стираємо після закриття (поки є ненадіслані офлайн чеки — лишаємо). Разова дія без зміни (запит
 * до ДПС власника) — ключ із сервера лише в пам’яті на 10 хв. Сервер недоступний під час
 * завантаження ключа або сховище не налаштоване — ключ лишається на пристрої й піде на сервер пізніше.
 * Пароль перевіряє бібліотека підпису ІІТ (lib/eusign.js) під час завантаження.
 */

import { apiFetch } from '@/lib/api'
import { getAccountToken, getCurrentUser, subscribe as subscribeAuth } from '@/lib/auth'
import { inspectKeyWithPassword, SignError } from '@/lib/eusign'
import { describeCertificate, findCertificates, ownerCertificate } from '@/lib/x509'
import { delay } from '@/lib/utils'

// { [userId]: { fileName, size, uploadedAt, data, password, certFileName?, owner, organization,
//               taxId, issuer, validFrom, validTo } }
const KEP_KEY = 'ebox.mock.kep'
const DELAY_MS = 500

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
    return localStorage.getItem(KEP_KEY)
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

function writeAll(all) {
  try {
    localStorage.setItem(KEP_KEY, JSON.stringify(all))
  } catch {
    throw new KepError('Не вдалося зберегти ключ. Перевірте налаштування браузера.', {
      code: 'STORAGE_UNAVAILABLE',
    })
  }
  listeners.forEach((listener) => listener())
}

/** Підписка на зміни ключа та на зміну профілю. */
export function subscribe(listener) {
  listeners.add(listener)
  refreshKepInfo() // відкриті дані ключа з сервера (ключ, завантажений на іншому пристрої)
  const unsubscribeAuth = subscribeAuth(listener)
  const onStorage = (event) => {
    if (event.key === null || event.key === KEP_KEY) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    unsubscribeAuth()
    window.removeEventListener('storage', onStorage)
  }
}

let cachedKey = null
let cachedInfo = null

/**
 * Ключ активного профілю — лише відкриті дані (без файлу й пароля):
 * { fileName, size, uploadedAt, owner, organization, taxId, issuer, validFrom, validTo } або null. Той самий об’єкт, поки дані не змінились.
 */
export function getKepSnapshot() {
  const userId = getCurrentUser()?.id ?? null
  const key = `${userId}|${readRaw()}`
  if (key !== cachedKey) {
    const saved = userId ? readAll()[userId] : null
    cachedInfo = saved
      ? {
          fileName: saved.fileName,
          size: saved.size,
          uploadedAt: saved.uploadedAt,
          owner: saved.owner ?? null,
          organization: saved.organization ?? null,
          taxId: saved.taxId ?? null,
          issuer: saved.issuer ?? null,
          validFrom: saved.validFrom ?? null,
          validTo: saved.validTo ?? null,
          onServer: Boolean(saved.onServer),
          encCertFileName: saved.encCertFileName ?? null,
        }
      : null
    cachedKey = key
  }
  return cachedInfo
}

/* ---------- операції ---------- */

function requireUser() {
  const user = getCurrentUser()
  if (!user) throw new KepError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  return user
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

/**
 * Завантажити ключ (або замінити наявний — ключ в акаунта один).
 * Власника, центр і термін дії беремо з сертифіката у файлі ключа, а якщо його там немає —
 * з окремого файлу сертифіката (certFile).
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

  const dataUrl = await fileToDataUrl(file)
  const user = requireUser()
  const material = { data: dataUrl, password, certData: certFile ? await fileToDataUrl(certFile) : null }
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
  // ключ — на сервер EBox (зашифровано); на пристрої лишається лише на час відкритої зміни
  const onServer = await uploadToServer(user.id, record, material)
  const all = readAll()
  all[user.id] = { ...record, onServer, ...(onServer && !hasOpenShiftHere(user.id) ? {} : material) }
  writeAll(all)
  return getKepSnapshot()
}

/* ---------- ключ на сервері EBox: пристрій бере його на час зміни ---------- */

const PUBLIC_KEYS = ['fileName', 'size', 'uploadedAt', 'owner', 'organization', 'taxId', 'issuer', 'validFrom', 'validTo', 'certFileName', 'encCertFileName']
const publicPart = (saved) => Object.fromEntries(PUBLIC_KEYS.map((k) => [k, saved?.[k] ?? null]))
const serverRequest = (userId, path, body) => apiFetch(path, { token: getAccountToken(userId), body })

/** Зберегти ключ на сервері. false — сервер недоступний або сховище не налаштоване (тоді ключ лише тут). */
async function uploadToServer(userId, info, material) {
  try {
    await serverRequest(userId, '/api/kep', { info: publicPart(info), material })
    return true
  } catch {
    return false
  }
}

/** Чи є на цьому пристрої відкрита зміна людини (тоді ключ тримаємо тут до закриття — підпис офлайн). */
function hasOpenShiftHere(userId) {
  try {
    const deviceId = localStorage.getItem('ebox.mock.deviceId')
    const shifts = JSON.parse(localStorage.getItem('ebox.mock.shifts') ?? '{}') ?? {}
    return Object.values(shifts).some((s) => s?.runtime !== 'server' && s?.openedBy === userId && (!s.deviceId || s.deviceId === deviceId))
  } catch {
    return false
  }
}

const withoutMaterial = (saved) => ({ ...publicPart(saved), onServer: true })

const refreshed = new Set()
/**
 * Відкриті дані ключа з сервера (ключ, завантажений на іншому пристрої, видно й тут); старий ключ,
 * що лежить лише на цьому пристрої, — на сервер. Раз на запуск для кожного профілю.
 */
export function refreshKepInfo() {
  const user = getCurrentUser()
  if (!user || refreshed.has(user.id)) return
  refreshed.add(user.id)
  serverRequest(user.id, '/api/kep/info')
    .then(async ({ info, storage }) => {
      const local = readAll()[user.id]
      if (!info && local?.data && !local.onServer && storage) {
        const material = { data: local.data, password: local.password, certData: local.certData ?? null }
        if (await uploadToServer(user.id, local, material)) {
          const fresh = readAll()
          fresh[user.id] = hasOpenShiftHere(user.id) ? { ...fresh[user.id], onServer: true } : withoutMaterial(fresh[user.id])
          writeAll(fresh)
        }
        return
      }
      const all = readAll()
      if (info && JSON.stringify(publicPart(local)) !== JSON.stringify(publicPart(info))) {
        // ключ замінили на іншому пристрої — старий матеріал тут уже не той
        const replaced = Boolean(local?.uploadedAt) && local.uploadedAt !== info.uploadedAt
        all[user.id] = { ...(replaced ? {} : local), ...publicPart(info), onServer: true }
        writeAll(all)
      } else if (!info && local?.onServer) {
        delete all[user.id] // ключ видалили на іншому пристрої
        writeAll(all)
      }
    })
    .catch(() => refreshed.delete(user.id)) // немає зв’язку — спробуємо наступного разу
}

let transient = null // { userId, material, until } — ключ із сервера на одну дію (не на диску)

/**
 * Ключ для підпису: на пристрої (відкрита зміна) → щойно взятий із сервера → із сервера зараз.
 * hold — лишити на пристрої до закриття зміни (підпис і без інтернету). Немає — KepError NO_KEY.
 */
export async function obtainKepMaterial({ hold = false } = {}) {
  const user = requireUser()
  const local = readAll()[user.id]
  if (local?.data) return getKepMaterial()
  if (!local) throw new KepError('Спершу завантажте свій ключ КЕП у налаштуваннях акаунта', { code: 'NO_KEY' })
  let answer
  if (!hold && transient?.userId === user.id && transient.until > Date.now()) {
    answer = { material: transient.material }
  } else {
    try {
      answer = await serverRequest(user.id, '/api/kep')
    } catch (error) {
      throw new KepError(
        error?.offline
          ? 'Немає інтернету — ключ КЕП береться з сервера EBox під час відкриття зміни. Підключіться й спробуйте ще раз.'
          : error?.message || 'Не вдалося отримати ключ КЕП із сервера',
        { code: 'NO_KEY' }
      )
    }
  }
  if (!answer?.material) {
    throw new KepError('На сервері немає вашого ключа КЕП — завантажте його в налаштуваннях акаунта', { code: 'NO_KEY' })
  }
  if (hold) {
    const all = readAll()
    all[user.id] = { ...all[user.id], ...answer.material, onServer: true }
    writeAll(all)
    transient = null
    return getKepMaterial()
  }
  transient = { userId: user.id, material: answer.material, until: Date.now() + 10 * 60 * 1000 }
  return materialOf(answer.material)
}

/** Чи є на пристрої офлайн чеки, ще не надіслані в ДПС (тоді ключ ще потрібен: закон дозволяє офлайн до 36 год). */
function hasUnsentOffline() {
  try {
    return Object.values(JSON.parse(localStorage.getItem('ebox.fiscal.registrars') ?? '{}') ?? {}).some((st) => st?.offline)
  } catch {
    return false
  }
}

/**
 * Зміну закрито / передано / офлайн чеки надіслано: ключ, узятий із сервера, з пристрою стираємо —
 * якщо тут немає інших змін цієї людини й ненадісланих офлайн чеків.
 */
export function releaseKepMaterial(userId = getCurrentUser()?.id) {
  if (!userId) return
  const all = readAll()
  const saved = all[userId]
  if (!saved?.onServer || !saved.data || hasOpenShiftHere(userId) || hasUnsentOffline()) return
  all[userId] = withoutMaterial(saved)
  writeAll(all)
}


const fromDataUrl = (url) => Uint8Array.from(atob(url.split(',')[1] ?? ''), (c) => c.charCodeAt(0))

/**
 * Ключ активного профілю для підпису (лише для сервісу запитів до ДПС):
 * { key, password, certificates } або null. На екран ці дані не потрапляють.
 */
export function getKepMaterial() {
  const user = getCurrentUser()
  const saved = user ? readAll()[user.id] : null
  if (saved?.data) return materialOf(saved)
  if (user && transient?.userId === user.id && transient.until > Date.now()) return materialOf(transient.material)
  return null
}

const materialOf = (saved) => ({
  key: fromDataUrl(saved.data),
  password: saved.password,
  certificates: saved.certData ? [fromDataUrl(saved.certData)] : [],
})

/**
 * Чи годиться ключ (на сервері) для подання звітності до ДПС: є сертифікат шифрування і шифрування працює.
 * → { ok, encCert: { subject, issuer, validTo } | null, reason }. Нічого нікуди не надсилає.
 */
export async function checkKeyForFiling() {
  const user = requireUser()
  try {
    return await serverRequest(user.id, '/api/tax/filing-check', {})
  } catch (error) {
    throw new KepError(error?.offline ? 'Немає інтернету — перевірити ключ зараз не можна' : error?.message || 'Не вдалося перевірити ключ', { code: 'CHECK_FAILED' })
  }
}

/** Додати до ключа на сервері сертифікат шифрування (окремий файл від центру КЕП). */
export async function addEncryptionCert(file) {
  await inspectCertFile(file)
  const user = requireUser()
  let result
  try {
    result = await serverRequest(user.id, '/api/kep/enc-cert', { certData: await fileToDataUrl(file), certFileName: file.name })
  } catch (error) {
    throw new KepError(error?.offline ? 'Немає інтернету — сертифікат зараз не додати' : error?.message || 'Не вдалося додати сертифікат', { code: 'SAVE_FAILED', field: 'certFile' })
  }
  const all = readAll()
  if (all[user.id]) {
    all[user.id] = { ...all[user.id], encCertFileName: result?.info?.encCertFileName ?? file.name }
    writeAll(all)
  }
  return result
}

/** Видалити ключ акаунта. */
export async function deleteKepKey() {
  await delay(DELAY_MS)
  const user = requireUser()
  if (readAll()[user.id]?.onServer) {
    try {
      await serverRequest(user.id, '/api/kep/delete', {})
    } catch (error) {
      throw new KepError(error?.offline ? 'Немає інтернету — ключ на сервері зараз не видалити' : error?.message || 'Не вдалося видалити ключ', { code: 'DELETE_FAILED' })
    }
  }
  transient = null
  const all = readAll()
  delete all[user.id]
  writeAll(all)
}

let cachedDirectoryRaw = null
let cachedDirectory = {}

/**
 * Відкриті дані ключів усіх акаунтів: { [userId]: { owner, taxId, issuer, validTo } }.
 * Потрібно, щоб автоматично пов’язати касира з ДПС з учасником мережі за РНОКПП.
 * (У справжньому API це робить сервер — пароль і файл ключа сюди не потрапляють.)
 */
export function getKepDirectorySnapshot() {
  const raw = readRaw()
  if (raw !== cachedDirectoryRaw) {
    cachedDirectory = Object.fromEntries(
      Object.entries(readAll()).map(([userId, saved]) => [
        userId,
        {
          owner: saved.owner ?? null,
          taxId: saved.taxId ?? null,
          issuer: saved.issuer ?? null,
          validTo: saved.validTo ?? null,
        },
      ])
    )
    cachedDirectoryRaw = raw
  }
  return cachedDirectory
}
