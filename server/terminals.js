/**
 * Оплата з телефона на банківський термінал каси (рішення власника 2026-11-24). Браузер сам із терміналом з’єднатися не
 * може, тож посередник — комп’ютер із програмою EBox у тій самій локальній мережі:
 *   телефон → сервер → комп’ютер (живий канал, подія terminal) → термінал → комп’ютер → сервер → телефон.
 *
 *   find  — телефон питає, комп’ютери мережі відповідають, які термінали кас зараз на зв’язку (found). Лише комп’ютери й
 *           термінали з тієї самої локальної мережі, що й телефон (та сама зовнішня адреса); немає — картка без термінала.
 *   pay   — завдання (purchase / refund) одному комп’ютеру: queued → running → approved | declined | failed;
 *           не взяв за QUEUE_SEC — expired (після цього взяти його вже не можна: запізнілого списання не буде).
 *   Завдання — у базі (terminal_jobs): перезапуск сервера посеред оплати результату не губить; id дає телефон — повтор
 *   того самого запиту другої оплати не робить; взяти завдання може лише один раз один комп’ютер.
 *
 * Пошук (find) — у пам’яті цієї копії сервера, як і «живий» канал. hostId комп’ютера телефонам не віддаємо.
 */
import { createHash } from 'node:crypto'

import { ApiError, toAccount } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { clientIp } from './login-guard.js'
import { hostsOf, sendToHost } from './sync.js'
import { allKasy } from '../src/lib/kasy-core.js'
import { normalizeRules } from '../src/lib/rules.js'
import { formatShortName } from '../src/lib/user-name.js'

export const TERMINAL_SCHEMA = `
-- оплати з телефона на термінал каси (server/terminals.js); старші за 30 днів стираються
CREATE TABLE IF NOT EXISTS terminal_jobs (
  id           text PRIMARY KEY,
  network_id   text NOT NULL,
  store_id     text,
  registrar_id text NOT NULL,
  terminal_key text NOT NULL,
  host_id      text NOT NULL,
  kind         text NOT NULL,
  amount       numeric(12,2) NOT NULL,
  rrn          text,
  state        text NOT NULL DEFAULT 'queued',
  stage        text,
  result       jsonb,
  user_id      text NOT NULL,
  user_name    text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS terminal_jobs_active ON terminal_jobs(terminal_key) WHERE state IN ('queued', 'running');
ALTER TABLE terminal_jobs ADD COLUMN IF NOT EXISTS host_user_id text;
`

const QUEUE_SEC = 10 // комп’ютер має взяти завдання за стільки
const RUN_SEC = 210 // відповідь термінала — до 180 с (src/lib/terminal WAIT_MS) + запас
const FIND_MS = 10 * 60 * 1000
const ID_RE = /^[\w-]{8,100}$/

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max)

/* ---------- права ---------- */

function rulesIn(network, userId) {
  if (network.ownerId === userId) return { owner: true, store: () => true }
  if (!(network.memberIds ?? []).includes(userId)) throw new ApiError(403, 'Немає доступу до цієї мережі', { code: 'FORBIDDEN' })
  const rules = normalizeRules(network.memberPermissions?.[userId], network)
  return { owner: false, store: (storeId, rule) => Boolean(rules.locations[storeId]?.[rule]) }
}

/** Мережа, у якій людина може продавати (повертати) в цьому магазині. */
async function saleNetwork({ user }, body, rules = ['sell', 'refund']) {
  const network = await loadNetwork(str(body?.networkId))
  const storeId = str(body?.storeId)
  if (!(network.stores ?? []).some((s) => s.id === storeId)) throw new ApiError(404, 'Магазин не знайдено', { code: 'NOT_FOUND' })
  const access = rulesIn(network, user.id)
  if (!rules.some((rule) => access.store(storeId, rule))) throw new ApiError(403, 'Немає правила на продаж у цьому магазині', { code: 'FORBIDDEN' })
  return { network, storeId }
}

/**
 * Каси мережі з терміналом (src/lib/kasy-core.js; термінал прив’язують до каси в налаштуваннях магазину, рішення власника
 * 2026-12-02): [{ registrarId (id каси), name, storeId, storeName, terminal }].
 */
function registrarsWithTerminal(network) {
  return allKasy(network)
    .filter((k) => k.terminal)
    .map((k) => ({ registrarId: k.id, name: k.name, storeId: k.storeId, storeName: (network.stores ?? []).find((s) => s.id === k.storeId)?.name ?? '', terminal: k.terminal }))
}

/** Той самий термінал, хоч хто з комп’ютерів його бачить; USB — лише на своєму комп’ютері (його id — лише відбитком). */
const keyOf = (networkId, terminal, hostId) => (terminal.connection === 'usb' ? `usb:${createHash('sha256').update(hostId).digest('hex').slice(0, 24)}` : `${networkId}:${terminal.host}:${terminal.port ?? 2000}`)

/* ---------- та сама локальна мережа ---------- */

/** Адреса для порівняння: IPv4 — уся, IPv6 — перші 64 біти (однакові в усіх пристроїв однієї мережі). */
export function lanOf(ip) {
  const value = str(ip).replace(/^::ffff:/i, '')
  if (/^\d+\.\d+\.\d+\.\d+$/.test(value)) return value
  if (!value.includes(':')) return value
  const [head, tail] = value.split('::')
  const a = head ? head.split(':') : []
  const b = tail ? tail.split(':') : []
  const full = value.includes('::') ? [...a, ...Array(Math.max(0, 8 - a.length - b.length)).fill('0'), ...b] : a
  return full.slice(0, 4).map((x) => parseInt(x || '0', 16).toString(16)).join(':')
}
const sameLan = (a, b) => Boolean(a && b && lanOf(a) === lanOf(b))
/** IPv4 чи IPv6 — адреси різних видів порівняти не можна. */
const ipKind = (ip) => (lanOf(ip).includes(':') ? 'IPv6' : 'IPv4')
/**
 * Та сама мережа магазину — або не можна сказати: телефон вийшов в інтернет через IPv6, а комп’ютер через IPv4 (чи навпаки) —
 * у тій самій Wi-Fi так буває постійно (iPhone надає перевагу IPv6). Тоді вважаємо, що мережа та сама (власник 2026-12-10:
 * «каса правильная но нету почему-то связи на телефоне сеть локальная 1»); картку однаково прикладають до термінала.
 */
const maybeSameLan = (a, b) => sameLan(a, b) || Boolean(a && b && ipKind(a) !== ipKind(b))

/* ---------- пошук ---------- */

const finds = new Map() // id → { userId, network, storeId, ip, expect: Set(hostId), answers: Map(hostId → { ip, name, items }), at }

/**
 * POST /api/terminal/find { networkId, storeId } → { id, configured, hosts, away }: спитати комп’ютери тієї самої локальної
 * мережі. away — скільки комп’ютерів мережі з EBox на зв’язку, але в іншій мережі (телефон не в Wi-Fi магазину — так і кажемо).
 */
export async function find(req, who, body) {
  const { network, storeId } = await saleNetwork(who, body)
  const now = Date.now()
  for (const [key, value] of finds) if (now - value.at > FIND_MS) finds.delete(key)
  // і каса без термінала, але з останнім відв’язаним (lastTerminal) — телефон перевіряє його зв’язок
  const configured = allKasy(network).some((k) => k.terminal || k.lastTerminal)
  const ip = clientIp(req)
  const all = configured ? hostsOf(`net:${network.id}`) : []
  const hosts = all.filter((h) => maybeSameLan(h.ip, ip))
  const id = crypto.randomUUID()
  // хто «тримає» кожен комп’ютер (акаунт його живого каналу): відповідати за нього й виконувати оплати може лише він (аудит 2026-12-08)
  finds.set(id, { userId: who.user.id, network, storeId, ip, expect: new Map(hosts.map((h) => [h.hostId, h.userId])), answers: new Map(), at: now })
  for (const host of hosts) sendToHost(host.hostId, { type: 'find', id, networkId: network.id })
  return { id, configured, hosts: hosts.length, away: all.length - hosts.length }
}

/** POST /api/terminal/found { id, hostId, name, terminals: [{ registrarId, state: 'ok' | 'busy' }] } — відповідь комп’ютера. */
export async function found(req, who, body) {
  const entry = finds.get(str(body?.id))
  const hostId = str(body?.hostId)
  if (!entry || !entry.expect.has(hostId) || entry.expect.get(hostId) !== who.user.id) return { ok: false }
  rulesIn(entry.network, who.user.id) // лише учасник цієї мережі
  const list = Array.isArray(body?.terminals) ? body.terminals.slice(0, 50) : []
  entry.answers.set(hostId, {
    ip: clientIp(req),
    name: str(body?.name, 60),
    items: list.map((t) => ({ registrarId: str(t?.registrarId), state: t?.state === 'busy' ? 'busy' : 'ok', last: t?.last === true })),
  })
  return { ok: true }
}

/** Знайдені термінали для телефона: лише з тієї самої локальної мережі, свій магазин першим; однаковий термінал — один раз. */
function terminalsOf(entry) {
  const regs = new Map(registrarsWithTerminal(entry.network).map((r) => [r.registrarId, r]))
  const out = new Map()
  for (const [hostId, answer] of entry.answers) {
    // комп’ютер уже вибрано за тією самою мережею (find); його відповідь могла піти іншою адресою (IPv4 / IPv6) — не відкидаємо
    if (!entry.expect.has(hostId)) continue
    for (const item of answer.items) {
      // відв’язаний термінал — лише стан для телефона (lastOf), оплати на нього немає
      if (item.last) continue
      const reg = regs.get(item.registrarId)
      if (!reg) continue
      const key = keyOf(entry.network.id, reg.terminal, hostId)
      const usb = reg.terminal.connection === 'usb'
      // host — що показати касиру: USB — комп’ютер, до якого під’єднано; мережевий — адреса термінала в мережі магазину
      const row = { key, registrarId: reg.registrarId, name: reg.name, storeId: reg.storeId, storeName: reg.storeName, host: usb ? answer.name : reg.terminal.host ?? '', here: reg.storeId === entry.storeId, state: item.state, hostId, hostUserId: entry.expect.get(hostId) }
      const cur = out.get(key)
      // той самий термінал на кількох касах — рядок каси цього магазину; «зайнятий» від когось одного — зайнятий
      const base = cur && (cur.here || !row.here) ? cur : row
      out.set(key, cur ? { ...base, state: cur.state === 'busy' || row.state === 'busy' ? 'busy' : 'ok' } : row)
    }
  }
  return [...out.values()].sort((a, b) => Number(b.here) - Number(a.here) || a.name.localeCompare(b.name, 'uk'))
}

function findOf(who, id) {
  const entry = finds.get(str(id))
  if (!entry || entry.userId !== who.user.id) throw new ApiError(404, 'Пошук термінала застарів — спробуйте ще раз', { code: 'FIND_EXPIRED' })
  return entry
}

/** Стан відв’язаних терміналів кас (lastTerminal) з тієї самої локальної мережі: [{ registrarId, state }] — лише показати. */
function lastOf(entry) {
  const off = new Set(allKasy(entry.network).filter((k) => !k.terminal && k.lastTerminal).map((k) => k.id))
  const out = new Map()
  for (const [hostId, answer] of entry.answers) {
    if (!entry.expect.has(hostId)) continue
    for (const item of answer.items) if (item.last && off.has(item.registrarId)) out.set(item.registrarId, { registrarId: item.registrarId, state: item.state })
  }
  return [...out.values()]
}

/** GET /api/terminal/find?id= → { done, terminals: [{ key, registrarId, name, storeName, host, here, state }], last: [{ registrarId, state }] }. */
export async function findResult(who, url) {
  const entry = findOf(who, url.searchParams.get('id'))
  return {
    done: entry.answers.size >= entry.expect.size,
    // скільки комп’ютерів каси відповіли (0 з 1 — програма на комп’ютері не відповіла)
    answered: entry.answers.size,
    // registrarId — каса з терміналом (телефон показує стан термінала кожної каси магазину)
    terminals: terminalsOf(entry).map(({ hostId: _hostId, ...t }) => t),
    last: lastOf(entry),
  }
}

/* ---------- завдання ---------- */

const jobView = (row) => ({ id: row.id, state: row.state, stage: row.stage, kind: row.kind, amount: Number(row.amount), result: row.result ?? null })

/** POST /api/terminal/pay { id, findId, key, kind, amount, rrn? } → завдання комп’ютеру каси. */
export async function pay(who, body) {
  const id = str(body?.id)
  if (!ID_RE.test(id)) throw new ApiError(400, 'Неправильна операція')
  const kind = body?.kind === 'refund' ? 'refund' : 'purchase'
  const amount = Math.round(Number(body?.amount) * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) throw new ApiError(400, 'Неправильна сума')
  // той самий запит ще раз (обрив зв’язку) — та сама оплата
  const again = (await pool.query('SELECT * FROM terminal_jobs WHERE id = $1', [id])).rows[0]
  if (again) {
    if (again.user_id !== who.user.id) throw new ApiError(403, 'Немає доступу', { code: 'FORBIDDEN' })
    return jobView(again)
  }
  const entry = findOf(who, body?.findId)
  // права — за свіжими даними мережі
  await saleNetwork(who, { networkId: entry.network.id, storeId: entry.storeId }, [kind === 'refund' ? 'refund' : 'sell'].concat(kind === 'refund' ? ['sell'] : []))
  const target = terminalsOf(entry).find((t) => t.key === str(body?.key, 300))
  if (!target) throw new ApiError(404, 'Термінал більше не на зв’язку', { code: 'NO_TERMINAL' })
  const client = await pool.connect()
  let row
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`terminal:${target.key}`])
    const busy = await client.query(
      `SELECT 1 FROM terminal_jobs WHERE terminal_key = $1 AND ((state = 'queued' AND created_at > now() - make_interval(secs => $2)) OR (state = 'running' AND updated_at > now() - make_interval(secs => $3))) LIMIT 1`,
      [target.key, QUEUE_SEC, RUN_SEC]
    )
    if (busy.rows.length) throw new ApiError(409, 'Термінал зайнятий іншою оплатою. Завершіть її й повторіть.', { code: 'BUSY' })
    row = (
      await client.query(
        `INSERT INTO terminal_jobs (id, network_id, store_id, registrar_id, terminal_key, host_id, kind, amount, rrn, user_id, user_name, host_user_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING *`,
        [id, entry.network.id, entry.storeId, target.registrarId, target.key, target.hostId, kind, amount, str(body?.rrn, 40) || null, who.user.id, formatShortName(who.user.lastName ? who.user : toAccount(who.user)), target.hostUserId ?? null]
      )
    ).rows[0]
    await client.query("DELETE FROM terminal_jobs WHERE created_at < now() - interval '30 days'")
    await client.query('COMMIT')
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
  sendToHost(target.hostId, { type: 'job', id })
  return jobView(row)
}

async function ownJob(who, id) {
  const row = (await pool.query('SELECT *, created_at < now() - make_interval(secs => $2) AS late, updated_at < now() - make_interval(secs => $3) AS stale FROM terminal_jobs WHERE id = $1', [str(id), QUEUE_SEC, RUN_SEC])).rows[0]
  if (!row || row.user_id !== who.user.id) throw new ApiError(404, 'Оплату не знайдено', { code: 'NOT_FOUND' })
  return row
}

/** GET /api/terminal/job?id= → стан (телефон питає, поки не закінчено). lost — комп’ютер так і не відповів. */
export async function job(who, url) {
  const row = await ownJob(who, url.searchParams.get('id'))
  if (row.state === 'queued' && row.late) {
    const done = await pool.query("UPDATE terminal_jobs SET state = 'expired', updated_at = now() WHERE id = $1 AND state = 'queued' RETURNING *", [row.id])
    return jobView(done.rows[0] ?? (await ownJob(who, row.id)))
  }
  return { ...jobView(row), lost: row.state === 'running' && row.stale }
}

/** POST /api/terminal/cancel { id }: ще не взято — скасовано; уже на терміналі — просимо комп’ютер перервати. */
export async function cancel(who, body) {
  const row = await ownJob(who, body?.id)
  const done = await pool.query("UPDATE terminal_jobs SET state = 'cancelled', updated_at = now() WHERE id = $1 AND state = 'queued' RETURNING *", [row.id])
  if (done.rows[0]) return jobView(done.rows[0])
  const now = await ownJob(who, row.id)
  if (now.state === 'running') sendToHost(now.host_id, { type: 'cancel', id: now.id })
  return jobView(now)
}

/* ---------- комп’ютер каси ---------- */

async function hostJob(who, body) {
  const row = (await pool.query('SELECT * FROM terminal_jobs WHERE id = $1', [str(body?.id)])).rows[0]
  // лише той комп’ютер і той акаунт, якому завдання дісталось (аудит 2026-12-08): інший учасник мережі, дізнавшись hostId, не
  // може «взяти» оплату чи записати їй вигаданий результат
  if (!row || row.host_id !== str(body?.hostId) || (row.host_user_id && row.host_user_id !== who.user.id)) throw new ApiError(404, 'Завдання не знайдено', { code: 'NOT_FOUND' })
  rulesIn(await loadNetwork(row.network_id), who.user.id)
  return row
}

/** POST /api/terminal/take { id, hostId } → завдання (один раз) або 409 — уже взято, скасовано чи запізно. */
export async function take(who, body) {
  const row = await hostJob(who, body)
  const done = await pool.query(
    "UPDATE terminal_jobs SET state = 'running', stage = 'connecting', updated_at = now() WHERE id = $1 AND state = 'queued' AND created_at > now() - make_interval(secs => $2) RETURNING *",
    [row.id, QUEUE_SEC]
  )
  if (!done.rows[0]) throw new ApiError(409, 'Завдання вже неактуальне', { code: 'GONE' })
  const j = done.rows[0]
  return { id: j.id, networkId: j.network_id, registrarId: j.registrar_id, kind: j.kind, amount: Number(j.amount), rrn: j.rrn, userName: j.user_name }
}

/** POST /api/terminal/stage { id, hostId, stage }. */
export async function stage(who, body) {
  const row = await hostJob(who, body)
  await pool.query("UPDATE terminal_jobs SET stage = $2, updated_at = now() WHERE id = $1 AND state = 'running'", [row.id, str(body?.stage, 20)])
  return { ok: true }
}

/** POST /api/terminal/result { id, hostId, card? | error? { message, code, midway, busy } } — підсумок (повтор безпечний). */
export async function result(who, body) {
  const row = await hostJob(who, body)
  const card = body?.card && typeof body.card === 'object' ? body.card : null
  const error = body?.error && typeof body.error === 'object' ? { message: str(body.error.message, 300), code: body.error.code === 'declined' ? 'declined' : 'unavailable', midway: Boolean(body.error.midway) } : null
  if (!card && !error) throw new ApiError(400, 'Порожній результат')
  const state = card ? 'approved' : error.code === 'declined' ? 'declined' : 'failed'
  await pool.query("UPDATE terminal_jobs SET state = $2, result = $3, stage = NULL, updated_at = now() WHERE id = $1 AND state = 'running'", [
    row.id,
    state,
    JSON.stringify(card ? { card } : { error }),
  ])
  return { ok: true }
}
