/**
 * Акаунти — через сервер EBox (server/auth.js, SYNC.md); кілька профілів на пристрої.
 *
 * Модель:
 *  - «профілі» — акаунти, в які виконано вхід на цьому пристрої (у кожного свій токен сервера);
 *  - «активний профіль» — з яким зараз працюють;
 *  - «сеанси» — входи акаунта на різних пристроях (Налаштування → Безпека), список — із сервера.
 * Вхід і реєстрація — потрібен інтернет; далі програма працює й без нього (дані — у локальній копії,
 * дії — у черзі синхронізації, lib/sync.js). Сеанс завершили з іншого пристрою — профіль відпадає
 * під час найближчої синхронізації.
 *
 * Перенесення: акаунт, створений на пристрої до сервера (стара локальна версія), переноситься
 * сам під час входу тією самою поштою й паролем — з тим самим id і ID-кодом, тож усі мережі,
 * товари й документи лишаються його.
 */
import { ApiError, apiFetch } from '@/lib/api'
import { newId } from '@/lib/utils'

const USERS_KEY = 'ebox.mock.users' // публічні профілі людей (для імен учасників) + старі локальні акаунти
const ACCOUNTS_KEY = 'ebox.mock.accounts'
const ACTIVE_KEY = 'ebox.mock.activeAccount'
const DEVICE_KEY = 'ebox.mock.deviceId'
// секрет пристрою для «відомих пристроїв» (server/auth.js) і позначка, що сервер його вже запам’ятав для профілю
const DEVICE_SECRET_KEY = 'ebox.deviceSecret'
const TRUSTED_KEY = 'ebox.deviceTrusted'
const LEGACY_SESSION_KEY = 'ebox.mock.session'

export class AuthError extends Error {
  /**
   * @param {string} message  текст для пользователя
   * @param {{ code?: string, field?: string }} [options]
   *   field — имя поля формы, к которому относится ошибка (если есть)
   */
  constructor(message, { code = 'UNKNOWN', field } = {}) {
    super(message)
    this.name = 'AuthError'
    this.code = code
    this.field = field
  }
}

/** Помилка сервера → AuthError (з полем форми). */
function toAuthError(err) {
  if (err instanceof AuthError) return err
  if (err instanceof ApiError) return new AuthError(err.message, { code: err.code, field: err.field })
  return new AuthError('Щось пішло не так. Спробуйте ще раз.')
}

/* ---------- хранилище ---------- */

function readRaw(key) {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function readJson(key, fallback) {
  try {
    const raw = readRaw(key)
    return raw ? JSON.parse(raw) : fallback
  } catch {
    return fallback
  }
}

function writeJson(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    throw new AuthError('Не вдалося зберегти дані. Перевірте налаштування браузера.', {
      code: 'STORAGE_UNAVAILABLE',
    })
  }
}

function removeKey(key) {
  try {
    localStorage.removeItem(key)
  } catch {
    // хранилище недоступно — удалять нечего
  }
}

// Перенос сессии из прошлой версии (один профиль) в список профилей.
function migrateLegacySession() {
  const legacy = readJson(LEGACY_SESSION_KEY, null)
  if (!legacy) return
  const accounts = readJson(ACCOUNTS_KEY, [])
  if (!accounts.some((a) => a.id === legacy.id)) {
    writeJson(ACCOUNTS_KEY, [...accounts, legacy])
  }
  if (!readRaw(ACTIVE_KEY)) writeJson(ACTIVE_KEY, legacy.id)
  removeKey(LEGACY_SESSION_KEY)
}
try {
  migrateLegacySession()
} catch {
  // хранилище недоступно
}

/* ---------- пристрій ---------- */

/** Постоянный id этого браузера / программы. */
function getDeviceId() {
  let id = readRaw(DEVICE_KEY)
  if (!id) {
    id = newId()
    try {
      localStorage.setItem(DEVICE_KEY, id)
    } catch {
      // без хранилища id живёт до перезагрузки
    }
  }
  return id
}

/** «Chrome · Windows», «Safari · iOS», «Програма EBox · Windows» и тип устройства. */
function describeDevice() {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent
  const os = /Windows/.test(ua)
    ? 'Windows'
    : /Android/.test(ua)
      ? 'Android'
      : /iPhone|iPad|iPod/.test(ua)
        ? 'iOS'
        : /Mac OS X/.test(ua)
          ? 'macOS'
          : /Linux/.test(ua)
            ? 'Linux'
            : 'невідома система'
  const isApp = typeof window !== 'undefined' && Boolean(window.ebox?.desktop)
  const browser = isApp
    ? 'Програма EBox'
    : /Edg\//.test(ua)
      ? 'Edge'
      : /OPR\//.test(ua)
        ? 'Opera'
        : /Firefox\//.test(ua)
          ? 'Firefox'
          : /Chrome\//.test(ua)
            ? 'Chrome'
            : /Safari\//.test(ua)
              ? 'Safari'
              : 'Браузер'
  const type = /Android|iPhone|iPad|iPod|Mobile/.test(ua) ? 'mobile' : 'desktop'
  return { deviceName: `${browser} · ${os}`, deviceType: type }
}

/** Цей пристрій (браузер / програма): постійний id і назва «Chrome · Windows» — для прив’язки каси. */
export function thisDevice() {
  const { deviceName } = describeDevice()
  return { id: getDeviceId(), name: deviceName }
}

/**
 * Секрет цього пристрою (не показується й не йде нікуди, крім входу): сервер запам’ятовує пристрої, з яких уже входили з
 * правильним паролем, і чужі помилки пароля не блокують вхід із них (аудит 2026-12-08).
 */
function getDeviceSecret() {
  let secret = readRaw(DEVICE_SECRET_KEY)
  if (!/^[\w-]{32,128}$/.test(secret ?? '')) {
    const bytes = crypto.getRandomValues(new Uint8Array(32))
    secret = btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
    try {
      localStorage.setItem(DEVICE_SECRET_KEY, secret)
    } catch {
      // без сховища — секрет на цей запуск
    }
  }
  return secret
}

const deviceForServer = () => ({ deviceId: getDeviceId(), secret: getDeviceSecret(), ...describeDevice() })

/* ---------- подписка на изменения (для React) ---------- */

const listeners = new Set()

function notify() {
  listeners.forEach((listener) => listener())
}

/** Подписка на изменения профилей. Возвращает функцию отписки. */
export function subscribe(listener) {
  listeners.add(listener)
  // изменения из других вкладок браузера
  const onStorage = (event) => {
    const keys = [ACCOUNTS_KEY, ACTIVE_KEY, USERS_KEY]
    if (event.key === null || keys.includes(event.key)) listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

let cachedSnapshot = null
let cachedKey = null

/**
 * Текущее состояние: { accounts, currentUser }.
 * Профілі без токена сервера (стара локальна версія) не діють — треба увійти ще раз.
 */
export function getAuthSnapshot() {
  const accountsRaw = readRaw(ACCOUNTS_KEY)
  const activeRaw = readRaw(ACTIVE_KEY)
  const key = `${accountsRaw}|${activeRaw}`
  if (key !== cachedKey) {
    const accounts = readJson(ACCOUNTS_KEY, []).filter((a) => a.token)
    const activeId = readJson(ACTIVE_KEY, null)
    const currentUser = accounts.find((a) => a.id === activeId) ?? accounts[0] ?? null
    cachedSnapshot = { accounts, currentUser }
    cachedKey = key
  }
  return cachedSnapshot
}

/** Токен сервера для профілю (синхронізація). */
export function getAccountToken(userId) {
  // зі знімка (розбирається лише після змін) — функцію кличуть на кожну перевірку прав
  return getAuthSnapshot().accounts.find((a) => a.id === userId)?.token ?? null
}

/* ---------- профили ---------- */

function normalizeEmail(email) {
  return email.trim().toLowerCase()
}

/** Хеш пароля старої локальної версії — лише щоб перенести старий акаунт на сервер. */
async function legacyHash(password) {
  if (!globalThis.crypto?.subtle) return password
  const bytes = new TextEncoder().encode(password)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('')
}

/** Публічний профіль людини — у список людей пристрою (імена учасників мереж). */
export function rememberUsers(profiles) {
  if (!profiles?.length) return
  const users = readJson(USERS_KEY, [])
  const byId = new Map(users.map((u) => [u.id, u]))
  let changed = false
  for (const p of profiles) {
    const current = byId.get(p.id)
    const next = { ...(current ?? {}), ...toPublicProfile(p) }
    // старий локальний акаунт уже на сервері — хеш пароля більше не потрібен
    if (current?.passwordHash && current.migrated) delete next.passwordHash
    if (JSON.stringify(current) !== JSON.stringify(next)) {
      byId.set(p.id, next)
      changed = true
    }
  }
  if (changed) writeJson(USERS_KEY, [...byId.values()])
}

/** Профіль із сервера → у список профілів і активним. */
function signIn({ user, token, sessionId }) {
  const account = { ...user, token, sessionId }
  const accounts = readJson(ACCOUNTS_KEY, []).filter((a) => a.id !== account.id)
  writeJson(ACCOUNTS_KEY, [...accounts, account])
  writeJson(ACTIVE_KEY, account.id)
  rememberUsers([user])
  notify()
  const { token: _token, ...publicAccount } = account
  return publicAccount
}

/**
 * Реєстрація (власник 2026-12-08): акаунт активує код із листа → { needCode, purpose: 'activate', ticket, email, resendIn }.
 * Далі — verifyEmailCode(ticket, code): тоді профіль додається в список і стає активним.
 * @param {{ lastName: string, firstName: string, middleName?: string, email: string, password: string }} data
 */
export async function register(data) {
  const email = normalizeEmail(data.email)
  try {
    const result = await apiFetch('/api/auth/register', {
      body: {
        lastName: data.lastName,
        firstName: data.firstName,
        middleName: data.middleName ?? '',
        email,
        password: data.password,
        // натиснув «Зареєструватися» під текстом про оферту й політику — прийняв їх (pages/register-page.jsx)
        acceptTerms: true,
        device: deviceForServer(),
      },
    })
    return result.needCode ? result : signIn(result)
  } catch (err) {
    throw toAuthError(err)
  }
}

/* ---------- код із листа, відновлення пароля, нова пошта (server/email-auth.js) ---------- */

/** Код з листа (активація чи вхід з нового пристрою) → профіль увійшов і активний. Помилка коду — поле 'code'. */
export async function verifyEmailCode(ticket, code) {
  try {
    return signIn(await apiFetch('/api/auth/verify', { body: { ticket, code, device: deviceForServer() } }))
  } catch (err) {
    throw toAuthError(err)
  }
}

/** «Надіслати ще раз» → { resendIn } (секунд до наступного разу). */
export async function resendEmailCode(ticket) {
  try {
    return await apiFetch('/api/auth/resend', { body: { ticket, device: deviceForServer() } })
  } catch (err) {
    throw toAuthError(err)
  }
}

/** «Забули пароль?» — лист із посиланням (відповідь однакова, є такий акаунт чи ні) → { resendIn }. */
export async function requestPasswordReset(email) {
  try {
    return await apiFetch('/api/auth/forgot', { body: { email: normalizeEmail(email) } })
  } catch (err) {
    throw toAuthError(err)
  }
}

/** Посилання з листа: чий пароль задаємо → { email }. Застаріле чи використане — AuthError code 'LINK_EXPIRED'. */
export async function getResetInfo(token) {
  try {
    return await apiFetch('/api/auth/reset/check', { body: { token } })
  } catch (err) {
    throw toAuthError(err)
  }
}

/** Новий пароль за посиланням → профіль увійшов на цьому пристрої (інші пристрої акаунта вийшли). */
export async function resetPassword(token, password) {
  try {
    return signIn(await apiFetch('/api/auth/reset', { body: { token, password, device: deviceForServer() } }))
  } catch (err) {
    throw toAuthError(err)
  }
}

/** «Це був не я» з листа на стару пошту → { email, resetToken }: пошту повернуто, далі — новий пароль. */
export async function undoEmailChange(token) {
  try {
    return await apiFetch('/api/auth/email/undo', { body: { token } })
  } catch (err) {
    throw toAuthError(err)
  }
}

/**
 * Новий працівник за посиланням власника (server/members.js acceptInvite): створює пароль → акаунт працівника з ПІБ і поштою
 * з посилання, одразу в мережі з роллю й увійшов на цьому пристрої (профіль — у списку й активним). → { networkId, storeId }
 */
export async function acceptStaffInvite(token, password) {
  try {
    const result = await apiFetch('/api/members/join', { body: { token, password, device: deviceForServer() } })
    signIn(result)
    return { networkId: result.networkId, storeId: result.storeId }
  } catch (err) {
    throw toAuthError(err)
  }
}

/**
 * Вход по почте и паролю. Профиль добавляется в список и становится активным.
 * Новий пристрій чи непідтверджена пошта — замість профілю { needCode, purpose: 'login' | 'activate', ticket, email, resendIn }
 * (власник 2026-12-08): далі verifyEmailCode.
 * Сервер ще не знає цю пошту, але на пристрої є старий локальний акаунт із нею й тим самим паролем —
 * переносимо його на сервер (пошта, ім’я й пароль; id — новий від сервера) і входимо.
 * @param {{ email: string, password: string }} data
 */
export async function login({ email, password }) {
  const normalized = normalizeEmail(email)
  try {
    const result = await apiFetch('/api/auth/login', { body: { email: normalized, password, device: deviceForServer() } })
    return result.needCode ? result : signIn(result)
  } catch (err) {
    if (err instanceof ApiError && err.code === 'INVALID_CREDENTIALS') {
      const legacy = readJson(USERS_KEY, []).find((u) => u.email === normalized && u.passwordHash)
      if (legacy && legacy.passwordHash === (await legacyHash(password))) {
        try {
          const result = await apiFetch('/api/auth/register', {
            body: {
              lastName: legacy.lastName || 'Користувач',
              firstName: legacy.firstName || 'EBox',
              middleName: legacy.middleName ?? '',
              email: normalized,
              password, // id з пристрою сервер не бере (аудит 2026-12-06) — акаунт отримує новий
              device: deviceForServer(),
            },
          })
          writeJson(
            USERS_KEY,
            readJson(USERS_KEY, []).map((u) => (u.id === legacy.id ? { ...u, migrated: true } : u))
          )
          return result.needCode ? result : signIn(result)
        } catch (migrateErr) {
          // пошта на сервері вже є (інший пароль) — звичайна помилка входу
          if (!(migrateErr instanceof ApiError && migrateErr.code === 'EMAIL_TAKEN')) throw toAuthError(migrateErr)
        }
      }
      throw new AuthError('Неправильна пошта або пароль', { code: 'INVALID_CREDENTIALS' })
    }
    throw toAuthError(err)
  }
}

/** Переключиться на другой профиль из списка. */
export function switchAccount(id) {
  const accounts = getAuthSnapshot().accounts
  if (!accounts.some((a) => a.id === id)) return null
  writeJson(ACTIVE_KEY, id)
  notify()
  return accounts.find((a) => a.id === id)
}

/** Прибрати профіль з пристрою (вийшли або сеанс завершили з іншого пристрою). */
export function dropAccount(userId) {
  const accounts = readJson(ACCOUNTS_KEY, [])
  const remaining = accounts.filter((a) => a.id !== userId)
  const next = remaining.find((a) => a.token) ?? null
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(remaining))
    if (readJson(ACTIVE_KEY, null) === userId) {
      if (next) localStorage.setItem(ACTIVE_KEY, JSON.stringify(next.id))
      else localStorage.removeItem(ACTIVE_KEY)
    }
  } catch {
    // хранилище недоступно
  }
  notify()
  return next
}

/**
 * Выход только из активного профиля: он удаляется из списка,
 * активным становится следующий (если есть). Сеанс на сервері завершується (немає зв’язку —
 * профіль однаково прибираємо з пристрою). Інтерфейс кличе через components/app/safe-logout.jsx: спершу надіслати чергу
 * профілю, не вийшло — спитати (дії профілю, що вийшов, lib/sync прибирає з черги).
 * @returns {Promise<object|null>} новый активный профиль или null
 */
export async function logout() {
  const { currentUser } = getAuthSnapshot()
  if (!currentUser) return null
  const token = getAccountToken(currentUser.id)
  apiFetch('/api/auth/logout', { token, body: {} }).catch(() => {})
  return dropAccount(currentUser.id)
}

/** Текущий (активный) пользователь или null. */
export function getCurrentUser() {
  return getAuthSnapshot().currentUser
}

/* ---------- налаштування акаунта ---------- */

function requireCurrentUser() {
  const user = getCurrentUser()
  if (!user) throw new AuthError('Увійдіть в акаунт', { code: 'UNAUTHORIZED' })
  return user
}

/** Запит від імені активного профілю. */
async function asCurrent(path, body) {
  const user = requireCurrentUser()
  try {
    return await apiFetch(path, { token: getAccountToken(user.id), body })
  } catch (err) {
    throw toAuthError(err)
  }
}

/** Профіль із сервера — у профіль пристрою й список людей. */
function saveAccount(user) {
  writeJson(
    ACCOUNTS_KEY,
    readJson(ACCOUNTS_KEY, []).map((a) => (a.id === user.id ? { ...a, ...user } : a))
  )
  rememberUsers([user])
  notify()
}

/** Чи змінюється пошта активного профілю (тоді — код на нову пошту). */
export function isEmailChange(email) {
  const current = getCurrentUser()
  return Boolean(current) && normalizeEmail(email) !== current.email
}

/** Профіль: прізвище, ім’я, по батькові. Пошта — окремо, кодом (startEmailChange / confirmEmailChange). */
export async function updateProfile({ lastName, firstName, middleName = '' }) {
  const { user } = await asCurrent('/api/auth/profile', { lastName, firstName, middleName })
  saveAccount(user)
}

/** Нова пошта: спершу код на ТЕПЕРІШНЮ пошту → { needCode, purpose: 'email_old', ticket, email, resendIn }. Помилки — поле 'email'. */
export async function startEmailChange(email) {
  return asCurrent('/api/auth/email/start', { email: normalizeEmail(email) })
}

/** Код з теперішньої пошти → код на нову; код з нової пошти → пошту змінено (ніхто не виходить; на стару — лист «Це був не я»). */
export async function confirmEmailChange(ticket, code) {
  // код з теперішньої пошти (аудит безпеки 2026-12-09) → { challenge }: далі код на нову
  const result = await asCurrent('/api/auth/email/confirm', { ticket, code })
  if (result?.needCode) return { challenge: result }
  saveAccount(result.user)
  return { user: result.user }
}

/** Фото профілю: data-URL квадратного зображення або '' — прибрати фото. */
export async function updateAvatar(avatarUrl) {
  const { user } = await asCurrent('/api/auth/profile', { avatarUrl: avatarUrl ?? '' })
  saveAccount(user)
}

/**
 * Скільки днів цьому пристрою ще чекати, щоб змінювати пароль і виходити з інших пристроїв (0 — можна; власник 2026-12-09:
 * «только при условии что устройство … уже 7 дней привязанно»). Немає зв’язку — null.
 */
export async function deviceDaysLeft() {
  try {
    const { daysLeft } = await asCurrent('/api/auth/device', { device: deviceForServer() })
    return typeof daysLeft === 'number' ? daysLeft : null
  } catch {
    return null
  }
}

/**
 * Безпека: змінити пароль (власник 2026-12-09: «нажымаес сменить пароль код на почту мы вводим и вписываем новый пароль 2 раза»).
 * Крок 1 — код на пошту акаунта → { needCode, ticket, email, resendIn }.
 */
export async function startPasswordChange() {
  return asCurrent('/api/auth/password/start', { device: deviceForServer() })
}

/** Крок 2 — код і новий пароль. Усі ІНШІ пристрої акаунта виходять (власник 2026-12-08) → { signedOut } — скільки. */
export async function changePassword({ ticket, code, newPassword }) {
  const result = await asCurrent('/api/auth/password', { ticket, code, newPassword, device: deviceForServer() })
  refreshSessions()
  return result
}

/* ---------- пристрої (сеанси) — із сервера ---------- */

const sessionListeners = new Set()
let sessionsState = { userId: null, list: [] }
let sessionsLoading = null

/** Підписка на список пристроїв (use-sessions); перше читання — завантажує його із сервера. */
export function subscribeSessions(listener) {
  sessionListeners.add(listener)
  refreshSessions()
  const offAuth = (() => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  })()
  return () => {
    sessionListeners.delete(listener)
    offAuth()
  }
}

/** Оновити список пристроїв активного профілю із сервера (немає зв’язку — лишається, що було). */
export async function refreshSessions() {
  const user = getCurrentUser()
  if (!user) return
  if (sessionsLoading) return sessionsLoading
  sessionsLoading = apiFetch('/api/auth/sessions', { token: getAccountToken(user.id) })
    .then(({ sessions }) => {
      sessionsState = {
        userId: user.id,
        list: sessions.sort(
          (a, b) => Number(b.isCurrent) - Number(a.isCurrent) || String(b.lastActiveAt).localeCompare(String(a.lastActiveAt))
        ),
      }
      sessionListeners.forEach((l) => l())
    })
    .catch(() => {})
    .finally(() => {
      sessionsLoading = null
    })
  return sessionsLoading
}

/**
 * Пристрої активного профілю: [{ id, deviceName, deviceType, createdAt, lastActiveAt, isCurrent }],
 * поточний — першим, далі за часом останньої активності.
 */
export function getSessionsSnapshot() {
  const user = getCurrentUser()
  return sessionsState.userId === user?.id ? sessionsState.list : EMPTY
}
const EMPTY = []

/** Вийти з вибраного пристрою (не поточного). Лише з пристрою, відомого 7 днів (без пароля). */
export async function revokeSession(sessionId) {
  await asCurrent('/api/auth/sessions/revoke', { sessionId, device: deviceForServer() })
  await refreshSessions()
}

/** Вийти на всіх пристроях, крім поточного. Лише з пристрою, відомого 7 днів (без пароля). */
export async function revokeOtherSessions() {
  await asCurrent('/api/auth/sessions/revoke', { all: true, device: deviceForServer() })
  await refreshSessions()
}

/* ---------- публичные данные других пользователей (участники сетей) ---------- */

/** Только то, что можно показывать другим: имя, ID, фото. Без почты и пароля. */
function toPublicProfile(user) {
  return {
    id: user.id,
    lastName: user.lastName ?? '',
    firstName: user.firstName ?? '',
    middleName: user.middleName ?? '',
    email: user.email ?? '',
    avatarUrl: user.avatarUrl ?? '',
    // акаунт працівника — мережа, у якій працює (server/auth.js toAccount); null — власник бізнесу
    staffOf: user.staffOf ?? null,
  }
}

/** Публичные данные пользователя по внутреннему id или null. */
export function getPublicProfile(id) {
  const user = readJson(USERS_KEY, []).find((u) => u.id === id)
  return user ? toPublicProfile(user) : null
}

/**
 * Пристрої, на яких уже увійшли (до появи «відомих пристроїв»), — запам’ятати на сервері один раз для кожного профілю:
 * інакше чужі помилки пароля блокували б їм наступний вхід (аудит 2026-12-08, server/auth.js trustDevice).
 */
async function trustThisDevice() {
  for (const account of readJson(ACCOUNTS_KEY, [])) {
    if (!account?.token || readRaw(`${TRUSTED_KEY}.${account.id}`)) continue
    try {
      await apiFetch('/api/auth/device', { token: account.token, body: { device: deviceForServer() } })
      localStorage.setItem(`${TRUSTED_KEY}.${account.id}`, '1')
    } catch {
      // немає зв’язку чи вхід уже недійсний — спробуємо під час наступного запуску
    }
  }
}
if (typeof window !== 'undefined') setTimeout(() => trustThisDevice(), 8000)
