/**
 * Телефони каси (власник 2026-12-10, варіант B): суму на термінал каси надсилає лише телефон, який підключили до цієї каси
 * QR-кодом на її комп’ютері. Мережа й адреси в інтернеті більше не важать.
 *
 *   code   — комп’ютер каси (програма EBox, живий канал з hostId) бере одноразовий код на 2 хв: QR + 8 знаків;
 *   pair   — телефон віддає код → підключений до каси. Прив’язка — до сеансу входу телефона (секретний токен, не id
 *            пристрою, який можна підробити): вийшли з профілю чи змінили пароль — підключення зникає саме;
 *   phones / remove — список підключених на комп’ютері каси й «Відключити».
 * Кожна каса окремо (власник 2026-12-10: «1 человек может работать … на другом магазине на другой кассе»): телефон пам’ятає
 * всі каси, до яких його підключили, і бере термінал тієї, де зараз продає. Права на продаж перевіряються щоразу заново.
 */
import { createHash, randomInt } from 'node:crypto'

import { ApiError, toAccount } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { hostsOf } from './sync.js'
import { allKasy } from '../src/lib/kasy-core.js'
import { normalizeRules } from '../src/lib/rules.js'
import { formatShortName } from '../src/lib/user-name.js'

export const PHONES_SCHEMA = `
-- телефони, підключені до каси QR-кодом (server/terminal-phones.js); session_id — сеанс входу телефона
CREATE TABLE IF NOT EXISTS terminal_phones (
  session_id  text NOT NULL,
  kasa_id     text NOT NULL,
  network_id  text NOT NULL,
  user_id     text NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (session_id, kasa_id)
);
CREATE INDEX IF NOT EXISTS terminal_phones_kasa ON terminal_phones(network_id, kasa_id);
-- одноразові коди підключення (зберігається лише відбиток)
CREATE TABLE IF NOT EXISTS terminal_pair_codes (
  code_hash   text PRIMARY KEY,
  network_id  text NOT NULL,
  kasa_id     text NOT NULL,
  user_id     text NOT NULL,
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz
);
`

export const CODE_SEC = 120
// 6 цифр «123-456» (власник 2026-12-10: «сократи код до 6 с 8»): на телефоні — цифрова клавіатура й клітинки, як код з листа.
// Підібрати не вийде: код живе 2 хв, одноразовий, 10 невдалих спроб — пауза 10 хв
const ALPHABET = '0123456789'
const CODE_LEN = 6
const MISS_LIMIT = 10 // невдалих спроб ввести код
const MISS_WINDOW_MS = 10 * 60 * 1000

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max)
const hash = (code) => createHash('sha256').update(`pair:${code}`).digest('hex')
/** Код з QR чи з поля: «123-456», «123 456», посилання …/#/pair/123456 → «123456». */
export function normalizeCode(raw) {
  const text = str(raw, 300)
  const fromLink = text.match(/pair\/([A-Za-z0-9\-–\s]+)/)?.[1] ?? text
  return fromLink.toUpperCase().replace(/[\s\-–—]/g, '')
}
/** Публічний id телефона в списку (сеанс не віддаємо). */
const phoneId = (sessionId) => createHash('sha256').update(`phone:${sessionId}`).digest('hex').slice(0, 20)

/** Каса мережі й право людини продавати / повертати в її магазині. */
async function kasaFor(who, networkId, kasaId) {
  const network = await loadNetwork(str(networkId))
  const kasa = allKasy(network).find((k) => k.id === str(kasaId))
  if (!kasa) throw new ApiError(404, 'Касу не знайдено', { code: 'NOT_FOUND' })
  if (!canSell(network, who.user.id, kasa.storeId)) throw new ApiError(403, 'Немає правила на продаж у магазині цієї каси', { code: 'FORBIDDEN' })
  return { network, kasa }
}

export function canSell(network, userId, storeId) {
  if (network.ownerId === userId) return true
  if (!(network.memberIds ?? []).includes(userId)) return false
  const rules = normalizeRules(network.memberPermissions?.[userId], network).locations[storeId]
  return Boolean(rules?.sell || rules?.refund)
}

/** Комп’ютер каси: запит іде з програми EBox цієї людини (живий канал із hostId), не з телефона й не з сайту. */
function requireHost(who, network, hostId) {
  const id = str(hostId, 80)
  if (!id || !hostsOf(`net:${network.id}`).some((h) => h.hostId === id && h.userId === who.user.id)) {
    throw new ApiError(403, 'Підключити телефон можна лише в програмі EBox на комп’ютері каси', { code: 'NOT_HOST' })
  }
}

/** POST /api/terminal/pair/code { networkId, kasaId, hostId } → { code, expiresAt } — новий код (попередній цієї каси гасне). */
export async function createCode(who, body) {
  const { network, kasa } = await kasaFor(who, body?.networkId, body?.kasaId)
  if (!kasa.terminal) throw new ApiError(409, 'До каси не підключено термінал', { code: 'NO_TERMINAL' })
  requireHost(who, network, body?.hostId)
  const code = Array.from({ length: CODE_LEN }, () => ALPHABET[randomInt(ALPHABET.length)]).join('')
  await pool.query('DELETE FROM terminal_pair_codes WHERE expires_at < now() - interval \'1 day\' OR (network_id = $1 AND kasa_id = $2 AND user_id = $3 AND used_at IS NULL)', [network.id, kasa.id, who.user.id])
  const row = (
    await pool.query('INSERT INTO terminal_pair_codes (code_hash, network_id, kasa_id, user_id, expires_at) VALUES ($1, $2, $3, $4, now() + make_interval(secs => $5)) RETURNING expires_at', [
      hash(code),
      network.id,
      kasa.id,
      who.user.id,
      CODE_SEC,
    ])
  ).rows[0]
  return { code, expiresAt: new Date(row.expires_at).toISOString() }
}

const misses = new Map() // userId → [час невдалої спроби]
function guard(userId) {
  const now = Date.now()
  const list = (misses.get(userId) ?? []).filter((t) => now - t < MISS_WINDOW_MS)
  misses.set(userId, list)
  if (list.length >= MISS_LIMIT) throw new ApiError(429, 'Забагато невдалих спроб. Спробуйте за 10 хвилин.', { code: 'TOO_MANY' })
  return () => list.push(now)
}

/** POST /api/terminal/pair { code } → { networkId, kasaId, kasaName, storeId, storeName } — цей телефон підключено до каси. */
export async function pair(who, body) {
  const miss = guard(who.user.id)
  const code = normalizeCode(body?.code)
  if (code.length !== CODE_LEN || [...code].some((c) => !ALPHABET.includes(c))) {
    miss()
    throw new ApiError(400, 'Код неправильний — перевірте й введіть ще раз', { code: 'BAD_CODE' })
  }
  const gone = () => {
    miss()
    return new ApiError(404, 'Код застарів або вже використаний. На комп’ютері каси натисніть «Додати телефон» ще раз.', { code: 'BAD_CODE' })
  }
  const found = (await pool.query('SELECT * FROM terminal_pair_codes WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()', [hash(code)])).rows[0]
  if (!found) throw gone()
  // права — до того, як код спрацює: людина без права продавати в цьому магазині чужий код не «з’їсть»
  const { network, kasa } = await kasaFor(who, found.network_id, found.kasa_id)
  // один раз: хто перший — той і підключився
  const used = await pool.query('UPDATE terminal_pair_codes SET used_at = now() WHERE code_hash = $1 AND used_at IS NULL AND expires_at > now()', [hash(code)])
  if (!used.rowCount) throw gone()
  await pool.query(
    `INSERT INTO terminal_phones (session_id, kasa_id, network_id, user_id) VALUES ($1, $2, $3, $4)
     ON CONFLICT (session_id, kasa_id) DO UPDATE SET user_id = EXCLUDED.user_id, created_at = now()`,
    [who.sessionId, kasa.id, network.id, who.user.id]
  )
  const store = (network.stores ?? []).find((s) => s.id === kasa.storeId)
  return { networkId: network.id, kasaId: kasa.id, kasaName: kasa.name, storeId: kasa.storeId, storeName: store?.name ?? '' }
}

/** Каси магазину, до яких підключено ЦЕЙ сеанс (телефон): [kasaId]. Сеанс живий — інакше запиту б не було. */
export async function pairedKasy(who, network, storeId) {
  const ids = new Set(allKasy(network).filter((k) => k.storeId === storeId).map((k) => k.id))
  if (!ids.size) return []
  const rows = (await pool.query('SELECT kasa_id FROM terminal_phones WHERE session_id = $1 AND network_id = $2', [who.sessionId, network.id])).rows
  return rows.map((r) => r.kasa_id).filter((id) => ids.has(id))
}

/** GET /api/terminal/phones?networkId=&kasaId= → { phones: [{ id, userName, deviceName, deviceType, at, here }] }. */
export async function phones(who, url) {
  const { network, kasa } = await kasaFor(who, url.searchParams.get('networkId'), url.searchParams.get('kasaId'))
  // вийшли з профілю / змінили пароль — сеансу немає, і підключення теж
  await pool.query('DELETE FROM terminal_phones p WHERE network_id = $1 AND kasa_id = $2 AND NOT EXISTS (SELECT 1 FROM sessions s WHERE s.id = p.session_id)', [network.id, kasa.id])
  const rows = (
    await pool.query(
      `SELECT u.*, p.session_id, p.user_id, p.created_at AS paired_at, s.device
       FROM terminal_phones p JOIN sessions s ON s.id = p.session_id JOIN users u ON u.id = p.user_id
       WHERE p.network_id = $1 AND p.kasa_id = $2 ORDER BY p.created_at DESC`,
      [network.id, kasa.id]
    )
  ).rows
  return {
    phones: rows.map((r) => ({
      id: phoneId(r.session_id),
      userName: formatShortName(toAccount(r)),
      deviceName: str(r.device?.deviceName, 80),
      deviceType: str(r.device?.deviceType, 20),
      at: new Date(r.paired_at).toISOString(),
      // людина без права продавати в магазині каси — підключення є, але оплата не пройде
      active: canSell(network, r.user_id, kasa.storeId),
    })),
  }
}

/** POST /api/terminal/phones/remove { networkId, kasaId, id } — «Відключити» на комп’ютері каси. */
export async function removePhone(who, body) {
  const { network, kasa } = await kasaFor(who, body?.networkId, body?.kasaId)
  requireHost(who, network, body?.hostId)
  const rows = (await pool.query('SELECT session_id FROM terminal_phones WHERE network_id = $1 AND kasa_id = $2', [network.id, kasa.id])).rows
  const target = rows.find((r) => phoneId(r.session_id) === str(body?.id, 40))
  if (target) await pool.query('DELETE FROM terminal_phones WHERE session_id = $1 AND kasa_id = $2', [target.session_id, kasa.id])
  return { ok: true }
}
