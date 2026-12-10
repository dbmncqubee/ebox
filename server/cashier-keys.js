/**
 * Ключ касира працівника — завантажує САМ касир, за запитом власника (власник 2026-12-10: «владелец нажимает кнопку
 * запросить ключ кассира эму приходит уведомление как в уведомление так и на почту … ссылка на страницу для загрузки ключа
 * этой ссылке не обязательно иметь авторизован аккаунт»). За законом ключ нікому не передають — тому власник лише просить.
 *
 * Власник у «Працівниках» → «Запросити ключ касира»: лист людині з посиланням на 7 днів (у базі — лише sha256 токена) і
 * сповіщення в EBox; навіть якщо сповіщення прибрали — у людини червона крапка на «Налаштуваннях» і вкладка «Ключ касира»,
 * поки запит чекає. За посиланням (без входу) чи з вкладки (зі входом): «Хто видав ключ» → файл ключа → пароль. Ключ лягає
 * під акаунт людини (server/kep.js saveCashierKey) — власник файлу й пароля не бачить. Після цього: людина продає від свого
 * ключа (network.ownKeySigners — власник може вимкнути), EBox питає ДПС, на яких ПРРО цей касир є (server/fops.js).
 * «Відкрити тут» (власник на касі, касир сама вибирає файл і вводить пароль) — окреме посилання на годину, листа не чіпає.
 *
 *   POST /api/kep/request { networkId, userId }          → { request } — запросити (лист + сповіщення); попередні посилання гаснуть
 *   POST /api/kep/request/here { networkId, userId }     → { token } — посилання на годину для цього пристрою
 *   POST /api/kep/request/cancel { networkId, userId }   → { ok }
 *   GET  /api/kep/people?networkId=                      → (server/kep.js) ключі й запити людей мережі — лише власнику
 *   GET  /api/kep/mine                                   → { requests: [{ networkId, network, owner, createdAt, expiresAt }], key }
 *   POST /api/kep/mine { networkId, info, material, ca } → { org } — завантажити зі своєї вкладки (є запит цієї мережі)
 *   POST /api/kep/link/info { token }                    → { name, network, owner, expiresAt } — без входу (токен у тілі, не в адресі)
 *   POST /api/kep/link { token, info, material, ca }     → { org } — без входу
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto'

import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { saveCashierKey } from './kep.js'
import { overLimit } from './login-guard.js'
import { appUrl, cashierKeyLetter } from './mail-templates.js'
import { enqueueMail, mailMode } from './outbox.js'
import { afterCashierKey } from './fops.js'

const sha256 = (text) => createHash('sha256').update(text).digest('hex')
const HOUR = 60 * 60 * 1000
const LINK_HOURS = 7 * 24
const mailText = (text, max = 60) =>
  String(text ?? '')
    .replace(/(https?:\/\/|www\.)\S*/gi, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max)
const fullName = (profile) => [profile?.lastName, profile?.firstName, profile?.middleName].filter(Boolean).join(' ')
const shortName = (profile) => {
  const initials = [profile?.firstName, profile?.middleName].filter(Boolean).map((x) => `${x.trim()[0]}.`).join(' ')
  return [profile?.lastName, initials].filter(Boolean).join(' ').trim()
}

async function ownerNetwork(user, networkId, userId) {
  const network = await loadNetwork(networkId).catch(() => null)
  if (!network || network.ownerId !== user.id) throw new ApiError(403, 'Ключ касира запитує лише власник мережі', { code: 'FORBIDDEN' })
  const id = String(userId ?? '')
  if (!(network.memberIds ?? []).map(String).includes(id)) throw new ApiError(404, 'Такого працівника в мережі немає', { code: 'NOT_FOUND' })
  return { network, id }
}

const personOf = async (id) => (await pool.query('SELECT id, email, profile FROM users WHERE id = $1', [id])).rows[0] ?? null

/** Дійсний запит людини в мережі (найновіше посилання). */
const pendingOf = async (networkId, userId) =>
  (
    await pool.query(
      `SELECT * FROM cashier_key_requests WHERE network_id = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now() ORDER BY created_at DESC LIMIT 1`,
      [networkId, userId]
    )
  ).rows[0] ?? null

const requestOf = (row) => (row ? { createdAt: row.created_at, expiresAt: row.expires_at, mail: row.mail_at ? 'queued' : 'off' } : null)

/** POST /api/kep/request — запросити ключ: лист + сповіщення; попередні посилання гаснуть. Не частіше раз на хвилину. */
export async function requestKey({ user }, body) {
  const { network, id } = await ownerNetwork(user, body?.networkId, body?.userId)
  const last = await pendingOf(network.id, id)
  if (last && !last.here && Date.now() - new Date(last.created_at).getTime() < 60_000) {
    throw new ApiError(429, 'Запит щойно надіслано — наступний можна через хвилину', { code: 'TOO_SOON' })
  }
  if (overLimit(`cashier-key:${network.id}:${id}`, 5, 24 * HOUR)) throw new ApiError(429, 'Сьогодні запит надсилали вже 5 разів. Спробуйте завтра.', { code: 'TOO_MANY_REQUESTS' })
  await pool.query('DELETE FROM cashier_key_requests WHERE network_id = $1 AND user_id = $2 AND used_at IS NULL', [network.id, id])
  const token = randomBytes(24).toString('base64url')
  const row = (
    await pool.query(
      `INSERT INTO cashier_key_requests (hash, id, network_id, user_id, created_by, expires_at)
       VALUES ($1, $2, $3, $4, $5, now() + interval '${LINK_HOURS} hours') RETURNING *`,
      [sha256(token), randomUUID(), network.id, id, user.id]
    )
  ).rows[0]
  const person = await personOf(id)
  let mailed = false
  if (person?.email && mailMode() !== 'off') {
    const owner = await personOf(user.id)
    const letter = cashierKeyLetter({
      owner: mailText(shortName(owner?.profile)),
      network: network.named === false ? '' : mailText(network.name),
      url: `${appUrl()}/#/cashier-key?token=${encodeURIComponent(token)}`,
      expiresAt: row.expires_at,
    })
    await enqueueMail({ to: person.email, kind: 'cashier-key', ref: `cashier-key:${row.id}`, ...letter })
    await pool.query('UPDATE cashier_key_requests SET mail_at = now() WHERE id = $1', [row.id])
    mailed = true
  }
  // посилання показуємо власнику лише без пошти (розробка) — як запрошення (server/members.js)
  return { request: requestOf({ ...row, mail_at: mailed ? new Date() : null }), ...(mailMode() !== 'on' ? { token } : {}) }
}

/** POST /api/kep/request/here — «Відкрити тут»: посилання на годину для цього пристрою (лист не гасне). */
export async function requestHere({ user }, body) {
  const { network, id } = await ownerNetwork(user, body?.networkId, body?.userId)
  if (overLimit(`cashier-key-here:${network.id}:${id}`, 20, 24 * HOUR)) throw new ApiError(429, 'Забагато спроб за день. Спробуйте завтра.', { code: 'TOO_MANY_REQUESTS' })
  const token = randomBytes(24).toString('base64url')
  await pool.query(
    `INSERT INTO cashier_key_requests (hash, id, network_id, user_id, created_by, expires_at, here)
     VALUES ($1, $2, $3, $4, $5, now() + interval '1 hour', true)`,
    [sha256(token), randomUUID(), network.id, id, user.id]
  )
  return { token }
}

/** POST /api/kep/request/cancel */
export async function cancelRequest({ user }, body) {
  const { network, id } = await ownerNetwork(user, body?.networkId, body?.userId)
  await pool.query('DELETE FROM cashier_key_requests WHERE network_id = $1 AND user_id = $2 AND used_at IS NULL', [network.id, id])
  return { ok: true }
}

/** Запити мережі, що чекають (для «Працівників»): { [userId]: { createdAt, expiresAt, mail } } — без посилань «тут». */
export async function pendingRequests(networkId) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (user_id) * FROM cashier_key_requests WHERE network_id = $1 AND used_at IS NULL AND expires_at > now() AND NOT here
     ORDER BY user_id, created_at DESC`,
    [networkId]
  )
  return Object.fromEntries(rows.map((r) => [r.user_id, requestOf(r)]))
}

/** Мережа запиту ще та сама: людина досі працює в ній. */
async function liveRequest(row) {
  if (!row || row.used_at || new Date(row.expires_at) <= new Date()) return null
  const network = await loadNetwork(row.network_id).catch(() => null)
  if (!network || !(network.memberIds ?? []).map(String).includes(String(row.user_id))) return null
  return network
}

const LINK_EXPIRED = () => new ApiError(410, 'Посилання вже використано або воно застаріло. Попросіть у власника нове.', { code: 'LINK_EXPIRED' })

async function byToken(token) {
  const row = (await pool.query('SELECT * FROM cashier_key_requests WHERE hash = $1', [sha256(String(token ?? ''))])).rows[0]
  const network = await liveRequest(row)
  if (!network) throw LINK_EXPIRED()
  return { row, network }
}

async function describe(row, network) {
  const [person, owner] = await Promise.all([personOf(row.user_id), personOf(network.ownerId)])
  return {
    name: fullName(person?.profile) || 'Працівник',
    network: network.named === false ? null : network.name,
    owner: shortName(owner?.profile),
    expiresAt: row.expires_at,
  }
}

/** Ключ збережено: усі посилання людини в цій мережі гаснуть, далі — ДПС і «від свого ключа» (server/fops.js). */
async function finish(row, network, saved) {
  await pool.query('UPDATE cashier_key_requests SET used_at = now() WHERE network_id = $1 AND user_id = $2 AND used_at IS NULL', [network.id, row.user_id])
  afterCashierKey(network.id, row.user_id, saved.org.taxId).catch((error) => console.error('afterCashierKey', error))
  return { org: saved.org }
}

/** POST /api/kep/link/info { token } — без входу: чий ключ і хто просить (токен у тілі, не в адресі — щоб не лягав у журнали). */
export async function linkInfo(token) {
  const { row, network } = await byToken(token)
  return describe(row, network)
}

/** POST /api/kep/link { token, info, material, ca } — без входу. 10 спроб на посилання за годину (пароль ключа). */
export async function linkUpload(body) {
  const hash = sha256(String(body?.token ?? ''))
  if (overLimit(`cashier-key-link:${hash}`, 10, HOUR)) throw new ApiError(429, 'Забагато спроб. Спробуйте за годину.', { code: 'TOO_MANY_REQUESTS' })
  const { row, network } = await byToken(body?.token)
  return finish(row, network, await saveCashierKey(row.user_id, body))
}

/** GET /api/kep/mine — запити до мене (вкладка «Ключ касира» й крапка на «Налаштуваннях») і мій ключ. */
export async function myRequests({ user }) {
  const { rows } = await pool.query(
    `SELECT DISTINCT ON (network_id) * FROM cashier_key_requests WHERE user_id = $1 AND used_at IS NULL AND expires_at > now() AND NOT here
     ORDER BY network_id, created_at DESC`,
    [user.id]
  )
  const requests = []
  for (const row of rows) {
    const network = await liveRequest(row)
    if (network) requests.push({ networkId: network.id, ...(await describe(row, network)), createdAt: row.created_at })
  }
  const key = (await pool.query('SELECT tax_id, info FROM kep_orgs WHERE user_id = $1 ORDER BY updated_at DESC LIMIT 1', [user.id])).rows[0]
  return {
    requests,
    key: key ? { taxId: key.tax_id, owner: key.info?.owner ?? null, validTo: key.info?.validTo ?? null, issuer: key.info?.issuer ?? null } : null,
  }
}

/** POST /api/kep/mine { networkId, info, material, ca } — зі своєї вкладки, коли є запит цієї мережі. */
export async function myUpload({ user }, body) {
  if (overLimit(`cashier-key-mine:${user.id}`, 10, HOUR)) throw new ApiError(429, 'Забагато спроб. Спробуйте за годину.', { code: 'TOO_MANY_REQUESTS' })
  const row = await pendingOf(String(body?.networkId ?? ''), user.id)
  const network = await liveRequest(row)
  if (!network) throw new ApiError(404, 'Запиту на ключ касира вже немає', { code: 'NOT_FOUND' })
  return finish(row, network, await saveCashierKey(user.id, body))
}
