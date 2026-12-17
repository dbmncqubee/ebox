/**
 * Пуш-сповіщення в браузер і телефон (Web Push; власник 2026-12-16). Підписку створює браузер (src/lib/push.js, public/sw.js), сервер
 * шле зашифроване повідомлення службі браузера: Google (Chrome, Android), Apple (iPhone — лише з екрана «Додому»), Mozilla, Microsoft.
 *
 * Підписка належить сеансу: вийшли з акаунта (самі, з іншого пристрою чи зміною пароля) — пристрій одразу мовчить (ON DELETE CASCADE).
 * Служба відповіла 404 / 410 — підписки більше немає, прибираємо. Ключі VAPID сервер створює сам при першому запуску й тримає в базі.
 * Адресу підписки надсилає пристрій, тож приймаємо лише адреси справжніх служб (HOSTS) — інакше сервер можна було б змусити стукати
 * куди завгодно. PUSH_TEST_HOST — лише для перевірок, на Railway не діє.
 */
import { generateVAPIDKeys, sendNotification } from 'web-push'

import { ApiError } from './auth.js'
import { pool } from './db.js'

const HOSTS = ['fcm.googleapis.com', 'web.push.apple.com', '.push.apple.com', '.push.services.mozilla.com', '.notify.windows.com']
const MAX_DEVICES = 10

export const PUSH_SCHEMA = `
CREATE TABLE IF NOT EXISTS push_keys (
  id          integer PRIMARY KEY CHECK (id = 1),
  public_key  text NOT NULL,
  private_key text NOT NULL
);
CREATE TABLE IF NOT EXISTS push_subscriptions (
  endpoint   text NOT NULL,
  user_id    text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  session_id text NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  p256dh     text NOT NULL,
  auth       text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (endpoint, user_id)
);
CREATE INDEX IF NOT EXISTS push_subscriptions_user ON push_subscriptions(user_id, created_at);
`

let keys = null
async function vapid() {
  if (keys) return keys
  const fresh = generateVAPIDKeys()
  await pool.query('INSERT INTO push_keys (id, public_key, private_key) VALUES (1, $1, $2) ON CONFLICT DO NOTHING', [fresh.publicKey, fresh.privateKey])
  const row = (await pool.query('SELECT * FROM push_keys WHERE id = 1')).rows[0]
  keys = { subject: 'https://ebox.org.ua', publicKey: row.public_key, privateKey: row.private_key }
  return keys
}

const testHost = () => (process.env.RAILWAY_ENVIRONMENT ? null : process.env.PUSH_TEST_HOST)

/** Адреса служби сповіщень браузера? */
export function isPushEndpoint(endpoint) {
  let url
  try {
    url = new URL(endpoint)
  } catch {
    return false
  }
  if (testHost() && url.host === testHost()) return true
  return url.protocol === 'https:' && !url.port && !url.username && HOSTS.some((h) => (h.startsWith('.') ? url.hostname.endsWith(h) : url.hostname === h))
}

/**
 * Надіслати на пристрої (сеанси) → скільки прийняли служби сповіщень. Не вийшло (немає зв’язку, служба лежить) — підписка
 * лишається, а саме повідомлення людина побачить у дзвіночку (server/shift-notices.js).
 */
export async function sendPush(sessionIds, message, { ttl = 3600 } = {}) {
  const { rows } = await pool.query('SELECT * FROM push_subscriptions WHERE session_id = ANY($1)', [sessionIds])
  if (!rows.length) return 0
  const vapidDetails = await vapid()
  const payload = JSON.stringify(message)
  const results = await Promise.all(
    rows.map(async (row) => {
      try {
        await sendNotification({ endpoint: row.endpoint, keys: { p256dh: row.p256dh, auth: row.auth } }, payload, { vapidDetails, TTL: ttl, urgency: 'high', timeout: 10_000 })
        return true
      } catch (err) {
        if (err.statusCode === 404 || err.statusCode === 410) await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [row.endpoint])
        // адреса підписки — секрет пристрою: у журнал лише служба й код
        else console.error(`Пуш: не надіслано (${new URL(row.endpoint).hostname}) — ${err.statusCode ?? err.message}`)
        return false
      }
    })
  )
  return results.filter(Boolean).length
}

const endpointOf = (body) => String(body?.endpoint ?? '').slice(0, 1000)

/** { key, on } — публічний ключ для підписки й чи ввімкнено сповіщення на цьому пристрої (endpoint) у цього акаунта. */
export async function state({ sessionId }, body) {
  const on = (await pool.query('SELECT 1 FROM push_subscriptions WHERE endpoint = $1 AND session_id = $2', [endpointOf(body), sessionId])).rowCount > 0
  return { key: (await vapid()).publicKey, on }
}

/** POST /api/push/subscribe { endpoint, keys: { p256dh, auth } } → { ok }. */
export async function subscribe({ user, sessionId }, body) {
  const endpoint = endpointOf(body)
  const p256dh = String(body?.keys?.p256dh ?? '')
  const auth = String(body?.keys?.auth ?? '')
  const bytes = (v) => Buffer.from(v, 'base64url').length
  if (!isPushEndpoint(endpoint) || bytes(p256dh) !== 65 || bytes(auth) !== 16) throw new ApiError(400, 'Цей браузер не підтримує сповіщення', { code: 'BAD_SUBSCRIPTION' })
  await pool.query(
    `INSERT INTO push_subscriptions (endpoint, user_id, session_id, p256dh, auth) VALUES ($1, $2, $3, $4, $5)
     ON CONFLICT (endpoint, user_id) DO UPDATE SET session_id = EXCLUDED.session_id, p256dh = EXCLUDED.p256dh, auth = EXCLUDED.auth, created_at = now()`,
    [endpoint, user.id, sessionId, p256dh, auth]
  )
  // тут server/shift-notices.js пам’ятає, про який день цьому пристрою вже нагадали
  await pool.query('INSERT INTO shift_devices (session_id) VALUES ($1) ON CONFLICT DO NOTHING', [sessionId])
  await pool.query('DELETE FROM push_subscriptions WHERE user_id = $1 AND endpoint NOT IN (SELECT endpoint FROM push_subscriptions WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2)', [user.id, MAX_DEVICES])
  return { ok: true }
}

/** POST /api/push/unsubscribe { endpoint } → { ok }. */
export async function unsubscribe({ user }, body) {
  await pool.query('DELETE FROM push_subscriptions WHERE endpoint = $1 AND user_id = $2', [endpointOf(body), user.id])
  return { ok: true }
}
