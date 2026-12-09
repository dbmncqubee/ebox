/**
 * Захист від підбору пароля (рішення власника 2026-11-19).
 *
 * Кожна невдала спроба (вхід, зміна пароля, реєстрація) рахується за двома ключами — пошта / акаунт і адреса (IP):
 *   пошта / акаунт — 5 помилок за 15 хв → пауза 1 хв, далі кожна наступна помилка подвоює паузу (до 30 хв);
 *   адреса         — 30 помилок за 15 хв (підбір по багатьох акаунтах) → пауза 15 хв;
 *   реєстрація     — 10 нових акаунтів з однієї адреси за годину.
 * Правильний пароль скидає лічильник пошти. Поки триває пауза, пароль навіть не перевіряємо — 429 «Забагато спроб».
 * Лічильники — у пам’яті сервера (один екземпляр на Railway); перезапуск їх обнуляє, і це прийнятно.
 */
import { ApiError } from './auth.js'

const WINDOW_MS = 15 * 60 * 1000
const ACCOUNT_FREE = 5
const ACCOUNT_MAX_PAUSE_MS = 30 * 60 * 1000
const IP_LIMIT = 30
const IP_PAUSE_MS = 15 * 60 * 1000
const REGISTER_LIMIT = 10
const REGISTER_WINDOW_MS = 60 * 60 * 1000

const records = new Map() // ключ → { failures: [час], lockedUntil }

function recordOf(key) {
  let record = records.get(key)
  if (!record) {
    record = { failures: [], lockedUntil: 0 }
    records.set(key, record)
  }
  return record
}

function prune(record, now, windowMs = WINDOW_MS) {
  record.failures = record.failures.filter((at) => now - at < windowMs)
}

function minutes(ms) {
  const m = Math.max(1, Math.ceil(ms / 60000))
  const word = m % 10 === 1 && m % 100 !== 11 ? 'хвилину' : [2, 3, 4].includes(m % 10) && ![12, 13, 14].includes(m % 100) ? 'хвилини' : 'хвилин'
  return `${m} ${word}`
}

function tooMany(waitMs) {
  return new ApiError(429, `Забагато невдалих спроб. Спробуйте через ${minutes(waitMs)}.`, { code: 'TOO_MANY_ATTEMPTS' })
}

/**
 * Адреса клієнта: за проксі Railway — ОСТАННЯ з X-Forwarded-For (її дописує сам проксі). Першу пише будь-хто в запиті — з нею
 * кожен запит мав «нову адресу» й обходив ліміти реєстрації та підбору (аудит 2026-12-06).
 */
export function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',').map((s) => s.trim()).filter(Boolean)
  return forwarded.at(-1) || req.socket?.remoteAddress || 'unknown'
}

/**
 * Спроба входу «в дорозі» (аудит 2026-12-06): рахуємо її ДО перевірки пароля — 500 одночасних запитів на одну пошту не
 * проходять усі разом, поки не записано першу помилку. На пошту — не більше 2 перевірок одночасно і не більше, ніж лишилось
 * спроб до паузи. → функція «спробу завершено».
 */
export function holdAttempt(accountKey) {
  const now = Date.now()
  const record = recordOf(`acc:${accountKey}`)
  prune(record, now)
  const pending = record.pending ?? 0
  // до паузи — стільки одночасних, скільки лишилось спроб (не більше 2); після паузи — по одній
  const limit = record.failures.length >= ACCOUNT_FREE ? 1 : Math.min(2, ACCOUNT_FREE - record.failures.length)
  if (pending >= limit) {
    throw tooMany(Math.max(60000, record.lockedUntil - now))
  }
  record.pending = pending + 1
  let done = false
  return () => {
    if (done) return
    done = true
    record.pending = Math.max(0, (record.pending ?? 1) - 1)
  }
}

/** Перед перевіркою пароля: якщо пошта / акаунт чи адреса на паузі — одразу 429. */
export function assertAllowed(accountKey, ip) {
  const now = Date.now()
  for (const key of [`acc:${accountKey}`, ip && `ip:${ip}`].filter(Boolean)) {
    const record = records.get(key)
    if (record && record.lockedUntil > now) throw tooMany(record.lockedUntil - now)
  }
}

/** Невдала спроба: рахуємо й, якщо треба, ставимо паузу. */
export function recordFailure(accountKey, ip) {
  const now = Date.now()
  const account = recordOf(`acc:${accountKey}`)
  prune(account, now)
  account.failures.push(now)
  const over = account.failures.length - ACCOUNT_FREE
  if (over >= 0) account.lockedUntil = now + Math.min(60000 * 2 ** over, ACCOUNT_MAX_PAUSE_MS)

  if (!ip) return // перевірка пароля з уже відкритого сеансу (зміна пошти / пароля) — лише за акаунтом
  const address = recordOf(`ip:${ip}`)
  prune(address, now)
  address.failures.push(now)
  if (address.failures.length >= IP_LIMIT) address.lockedUntil = now + IP_PAUSE_MS
}

/** Правильний пароль — лічильник пошти / акаунта з нуля (адресу не чіпаємо). */
export function recordSuccess(accountKey) {
  records.delete(`acc:${accountKey}`)
}

/** Реєстрація: не більше REGISTER_LIMIT нових акаунтів з однієї адреси за годину. */
export function assertCanRegister(ip) {
  const now = Date.now()
  const record = recordOf(`reg:${ip}`)
  prune(record, now, REGISTER_WINDOW_MS)
  if (record.failures.length >= REGISTER_LIMIT) throw tooMany(REGISTER_WINDOW_MS - (now - record.failures[0]))
  record.failures.push(now)
}

// прибирання старих записів раз на 10 хв (пам’ять не росте)
setInterval(() => {
  const now = Date.now()
  for (const [key, record] of records) {
    prune(record, now, key.startsWith('reg:') ? REGISTER_WINDOW_MS : WINDOW_MS)
    if (!record.failures.length && record.lockedUntil <= now && !record.pending) records.delete(key)
  }
}, 10 * 60 * 1000).unref()

/**
 * Простий ліміт запитів без входу (аудит 2026-12-06): напр. сторінка чека — 120 за хвилину з однієї адреси. Вгадати id чека
 * (128 випадкових біт) і так не вийде; ліміт — щоб ніхто не «молотив» базу.
 */
export function assertRate(key, limit, windowMs) {
  const now = Date.now()
  const record = recordOf(`rate:${key}`)
  prune(record, now, windowMs)
  if (record.failures.length >= limit) throw new ApiError(429, 'Забагато запитів. Спробуйте за хвилину.', { code: 'TOO_MANY_REQUESTS' })
  record.failures.push(now)
}

/**
 * Загальні ліміти запитів (аудит 2026-12-08): лічильник у вікні (без списку часів — дешево навіть на тисячі запитів).
 * → true, якщо цей запит уже понад ліміт. Ліміти щедрі (магазин із багатьма пристроями за однією адресою не впирається):
 * це захист від «молотіння» сервера, а не від звичайної роботи.
 */
const windows = new Map()
export function overLimit(key, limit, windowMs = 60_000) {
  const now = Date.now()
  let w = windows.get(key)
  if (!w || now - w.start >= windowMs) {
    w = { start: now, count: 0, windowMs }
    windows.set(key, w)
  }
  w.count += 1
  return w.count > limit
}
setInterval(() => {
  const now = Date.now()
  for (const [key, w] of windows) if (now - w.start >= w.windowMs) windows.delete(key)
}, 60 * 1000).unref()

/** Ліміти за замовчуванням (змінні середовища — якщо колись знадобиться змінити без нової версії). */
export const LIMITS = {
  apiPerIp: Number(process.env.RATE_API_PER_IP) || 3000, // усі /api з однієї адреси за хвилину
  apiPerUser: Number(process.env.RATE_API_PER_USER) || 1500, // запити одного акаунта за хвилину
  publicPerIp: 60, // звіти про помилки, CSP, запрошення — без входу
  dpsPerIp: 300, // проксі ДПС
  dpsPerUser: 60, // проксі ДПС з одного акаунта (лише з входом; документ ДПС — кілька на чек)
  tspPerIp: 120, // позначка часу КЕП
}
