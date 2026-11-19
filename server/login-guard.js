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

/** Адреса клієнта: за проксі Railway — перша з X-Forwarded-For. */
export function clientIp(req) {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()
  return forwarded || req.socket?.remoteAddress || 'unknown'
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
    if (!record.failures.length && record.lockedUntil <= now) records.delete(key)
  }
}, 10 * 60 * 1000).unref()
