/**
 * Оплата з телефона на банківський термінал каси (рішення власника 2026-11-24). Браузер сам із терміналом з’єднатися не
 * може, тож посередник — комп’ютер із програмою EBox у тій самій локальній мережі:
 *   телефон → сервер → комп’ютер (живий канал, подія terminal) → термінал → комп’ютер → сервер → телефон.
 *
 *   find  — телефон питає, комп’ютери мережі відповідають, які термінали кас зараз на зв’язку і який у каси принтер чеків
 *           (found). Лише каса, вибрана на цьому пристрої; доступ — за роллю в магазині (server/till.js);
 *           адреси в інтернеті більше не порівнюємо (IPv4 / IPv6, VPN, два провайдери ламали «ту саму мережу»).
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
import { canSell, tillOf } from './till.js'
import { findReceipts } from './receipts.js'
import { readRefundPermit } from './pricing.js'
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
-- повернення на картку — до чого (власник 2026-12-12): 'receipt:<id чека продажу>' чи 'rrn:<RRN оплати без чека>'
ALTER TABLE terminal_jobs ADD COLUMN IF NOT EXISTS refund_of text;
-- повернення за чеком — id чека повернення з дозволу сервера (аудит 2026-12-13): одне повернення на картку на один чек повернення
ALTER TABLE terminal_jobs ADD COLUMN IF NOT EXISTS return_id text;
`

const QUEUE_SEC = 10 // комп’ютер має взяти завдання за стільки
const RUN_SEC = 210 // відповідь термінала — до 180 с (src/lib/terminal WAIT_MS) + запас
const FIND_MS = 10 * 60 * 1000
const ID_RE = /^[\w-]{8,100}$/

const str = (v, max = 200) => String(v ?? '').trim().slice(0, max)

/* ---------- повернення на картку: лише за оплатою (власник 2026-12-12) ---------- */

const round2 = (n) => Math.round(n * 100) / 100

/**
 * Повернення на картку з телефона — НЕ довільна сума на довільну картку: лише за чеком продажу, оплаченим карткою
 * (body.receiptId), або за оплатою карткою, схваленою банком, на яку чека ще немає (body.purchaseRrn, касир передумав
 * продавати). RRN — з чека / оплати (не з телефона), сума — не більша за сплачене карткою мінус уже повернуте.
 * → { rrn, ref } або ApiError.
 */
async function refundBasis(network, user, body, amount, db = pool) {
  const receiptId = str(body?.receiptId, 100)
  const purchaseRrn = str(body?.purchaseRrn, 40)
  // скільки вже повертали на картку цим шляхом (і ще повертають)
  const jobsBack = async (ref) =>
    Number((await db.query("SELECT COALESCE(SUM(amount), 0) AS s FROM terminal_jobs WHERE network_id = $1 AND kind = 'refund' AND refund_of = $2 AND state IN ('queued', 'running', 'approved')", [network.id, ref])).rows[0].s)
  const tooMuch = (max) => new ApiError(409, max > 0 ? `На картку можна повернути не більше ${max.toFixed(2).replace('.', ',')} ₴` : 'За цією оплатою на картку вже все повернуто', { code: 'TOO_MANY' })
  if (receiptId) {
    // чеки — окремими записами або всередині старих змін (server/receipts.js)
    const sale = (await findReceipts({ id: receiptId, type: 'sale' }, { networkId: network.id, anyRuntime: true, limit: 1, db }))[0]?.receipt
    if (!sale?.card?.rrn) throw new ApiError(404, 'Чек продажу карткою не знайдено — повернути на картку можна лише за ним', { code: 'NOT_FOUND' })
    const backRows = await findReceipts({ refundOf: { receiptId } }, { networkId: network.id, anyRuntime: true, db })
    const byReceipts = backRows.reduce((acc, x) => acc + (Number(x.receipt.payments?.card) || 0), 0)
    const ref = `receipt:${receiptId}`
    const max = round2((Number(sale.payments?.card) || 0) - Math.max(byReceipts, await jobsBack(ref)))
    if (amount > max + 0.001) throw tooMuch(max)
    // лише з видатковим чеком (Закон 265/95, ст. 3; аудит 2026-12-13): сервер щойно перевірив чек повернення (cash.js
    // checkReturnDraft) і дав дозвіл на саме цю суму — без нього гроші на картку не йдуть, а один чек повернення — одне повернення
    const permit = readRefundPermit(body?.permit)
    if (!permit || permit.userId !== user.id || permit.networkId !== network.id || permit.receiptId !== receiptId || Math.abs(permit.card - amount) > 0.001) {
      throw new ApiError(409, 'На картку повертаємо лише разом із чеком повернення. Оновіть сторінку й оформіть повернення ще раз.', { code: 'NO_RETURN' })
    }
    const used = (await db.query("SELECT 1 FROM terminal_jobs WHERE network_id = $1 AND kind = 'refund' AND return_id = $2 AND state IN ('queued', 'running', 'approved') LIMIT 1", [network.id, permit.returnId])).rows.length
    if (used) throw new ApiError(409, 'За цим поверненням на картку вже повертали — проведіть чек повернення, удруге на картку не повертаємо', { code: 'REFUND_DONE' })
    return { rrn: String(sale.card.rrn), ref, returnId: permit.returnId, label: `за чеком №${sale.number ?? '—'}` }
  }
  if (purchaseRrn) {
    const paid = (
      await db.query("SELECT amount FROM terminal_jobs WHERE network_id = $1 AND kind = 'purchase' AND state = 'approved' AND result->'card'->>'rrn' = $2 ORDER BY created_at DESC LIMIT 1", [network.id, purchaseRrn])
    ).rows[0]
    if (!paid) throw new ApiError(404, 'Оплату карткою не знайдено — повернути на картку можна лише за нею', { code: 'NOT_FOUND' })
    // на цю оплату вже є чек — гроші повертають оформленим поверненням (інакше товар у покупця, а гроші — назад)
    const paidBy = await findReceipts({ type: 'sale', card: { rrn: purchaseRrn } }, { networkId: network.id, anyRuntime: true, limit: 1, db })
    if (paidBy.length) throw new ApiError(409, 'За цією оплатою вже є чек — оформіть повернення за чеком', { code: 'HAS_RECEIPT' })
    const ref = `rrn:${purchaseRrn}`
    const max = round2(Number(paid.amount) - (await jobsBack(ref)))
    if (amount > max + 0.001) throw tooMuch(max)
    return { rrn: purchaseRrn, ref, label: `оплата без чека, RRN ${purchaseRrn}` }
  }
  throw new ApiError(400, 'Повернення на картку — лише за чеком продажу', { code: 'NO_BASIS' })
}

/* ---------- права ---------- */

function rulesIn(network, userId) {
  if (network.ownerId === userId) return { owner: true, store: () => true }
  if (!(network.memberIds ?? []).includes(userId)) throw new ApiError(403, 'Немає доступу до цієї мережі', { code: 'FORBIDDEN' })
  const rules = normalizeRules(network.memberPermissions?.[userId], network)
  return { owner: false, store: (storeId, rule) => Boolean(rules.locations[storeId]?.[rule]) }
}

/**
 * Які правила потрібні (аудит 2026-12-13): оплата — «Продавати»; повернення за чеком — «Оформлювати повернення» (як і сам чек
 * повернення); скасувати оплату карткою без чека (касир передумав продавати) — «Продавати» чи «Оформлювати повернення».
 */
const refundRules = (kind, body) => (kind !== 'refund' ? ['sell'] : str(body?.receiptId, 100) ? ['refund'] : ['refund', 'sell'])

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

/* ---------- пошук ---------- */

const finds = new Map() // id → { userId, network, storeId, kasaId, expect: Map(hostId → userId), answers: Map(hostId → { ip, name, items, printer }), at }

/**
 * POST /api/terminal/find { networkId, storeId, kasaId, only? } → { id, configured, kasaId, hosts }: спитати комп’ютери мережі про
 * термінал і принтер вибраної каси (only: 'printer' — лише принтер, термінал не чіпаємо: швидко). Доступ — за роллю
 * (saleNetwork). hosts — скільки комп’ютерів з програмою EBox мережі на зв’язку. paired — для сторінок, відкритих до оновлення.
 */
export async function find(_req, who, body) {
  const { network, storeId } = await saleNetwork(who, body)
  const now = Date.now()
  for (const [key, value] of finds) if (now - value.at > FIND_MS) finds.delete(key)
  const kasa = tillOf(network, storeId, str(body?.kasaId, 100))
  const only = body?.only === 'printer' ? { only: 'printer' } : {}
  const hosts = hostsOf(`net:${network.id}`)
  const id = crypto.randomUUID()
  // хто «тримає» кожен комп’ютер (акаунт його живого каналу): відповідати за нього й виконувати оплати може лише він (аудит 2026-12-08)
  finds.set(id, { userId: who.user.id, network, storeId, kasaId: kasa.id, expect: new Map(hosts.map((h) => [h.hostId, h.userId])), answers: new Map(), at: now })
  for (const host of hosts) sendToHost(host.hostId, { type: 'find', id, networkId: network.id, kasaId: kasa.id, ...only })
  return { id, configured: Boolean(kasa.terminal), kasaId: kasa.id, paired: [kasa.id], hosts: hosts.length }
}

/** POST /api/terminal/found { id, hostId, name, terminals: [{ registrarId, state: 'ok' | 'busy' }] } — відповідь комп’ютера. */
export async function found(req, who, body) {
  const entry = finds.get(str(body?.id))
  const hostId = str(body?.hostId)
  if (!entry || !entry.expect.has(hostId) || entry.expect.get(hostId) !== who.user.id) return { ok: false }
  rulesIn(entry.network, who.user.id) // лише учасник цієї мережі
  const list = Array.isArray(body?.terminals) ? body.terminals.slice(0, 50) : []
  const printer = body?.printer && typeof body.printer === 'object' ? body.printer : null
  entry.answers.set(hostId, {
    ip: clientIp(req),
    // комп’ютер, на якому працює каса пристрою: який принтер чеків на ньому вибрано (rank — наскільки каса «його»)
    printer: printer ? { rank: Number(printer.rank) || 0, name: str(printer.name, 100), state: printer.state === 'ok' ? 'ok' : printer.state === 'missing' ? 'missing' : 'none' } : null,
    name: str(body?.name, 60),
    items: list.map((t) => ({ registrarId: str(t?.registrarId), state: t?.state === 'busy' ? 'busy' : 'ok' })),
  })
  return { ok: true }
}

/** Знайдений термінал вибраної каси; той самий термінал від кількох комп’ютерів — один раз. */
function terminalsOf(entry) {
  const regs = new Map(registrarsWithTerminal(entry.network).map((r) => [r.registrarId, r]))
  const out = new Map()
  for (const [hostId, answer] of entry.answers) {
    if (!entry.expect.has(hostId)) continue
    for (const item of answer.items) {
      const reg = regs.get(item.registrarId)
      if (!reg || reg.registrarId !== entry.kasaId) continue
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

/** Принтер чеків каси: { name, state } або null — жоден комп’ютер, що може друкувати в цьому магазині, не відповів, що каса його. */
function printerOf(entry) {
  const [best] = [...entry.answers]
    .filter(([hostId, a]) => a.printer && canSell(entry.network, entry.expect.get(hostId), entry.storeId))
    .map(([, a]) => a.printer)
    // спершу комп’ютери, де принтер справді є, далі — чия каса більше
    .sort((a, b) => Number(b.state === 'ok') - Number(a.state === 'ok') || a.rank - b.rank)
  return best ? { name: best.name, state: best.state } : null
}

/** GET /api/terminal/find?id= → { done, answered, terminals: [{ key, registrarId, name, storeName, host, here, state }], printer: { name, state } | null }. */
export async function findResult(who, url) {
  const entry = findOf(who, url.searchParams.get('id'))
  return {
    done: entry.answers.size >= entry.expect.size,
    // скільки комп’ютерів каси відповіли (0 з 1 — програма на комп’ютері не відповіла)
    answered: entry.answers.size,
    // registrarId — каса з терміналом (телефон показує стан термінала кожної каси магазину)
    terminals: terminalsOf(entry).map(({ hostId: _hostId, ...t }) => t),
    printer: printerOf(entry),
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
  await saleNetwork(who, { networkId: entry.network.id, storeId: entry.storeId }, refundRules(kind, body))
  const target = terminalsOf(entry).find((t) => t.key === str(body?.key, 300))
  if (!target) throw new ApiError(404, 'Термінал більше не на зв’язку', { code: 'NO_TERMINAL' })
  // повернення — лише за чеком чи оплатою, RRN і межа суми — звідти (не з телефона)
  const first = kind === 'refund' ? await refundBasis(entry.network, who.user, body, amount) : null
  const client = await pool.connect()
  let row
  let basis = null
  try {
    await client.query('BEGIN')
    // два повернення за тим самим чеком (оплатою) одночасно — по черзі: друге бачить, що перше вже забрало (аудит 2026-12-13)
    if (first) {
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`refund:${entry.network.id}:${first.ref}`])
      basis = await refundBasis(entry.network, who.user, body, amount, client)
    }
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`terminal:${target.key}`])
    const busy = await client.query(
      `SELECT 1 FROM terminal_jobs WHERE terminal_key = $1 AND ((state = 'queued' AND created_at > now() - make_interval(secs => $2)) OR (state = 'running' AND updated_at > now() - make_interval(secs => $3))) LIMIT 1`,
      [target.key, QUEUE_SEC, RUN_SEC]
    )
    if (busy.rows.length) throw new ApiError(409, 'Термінал зайнятий іншою оплатою. Завершіть її й повторіть.', { code: 'BUSY' })
    row = (
      await client.query(
        `INSERT INTO terminal_jobs (id, network_id, store_id, registrar_id, terminal_key, host_id, kind, amount, rrn, user_id, user_name, host_user_id, refund_of, return_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14) RETURNING *`,
        [id, entry.network.id, entry.storeId, target.registrarId, target.key, target.hostId, kind, amount, basis?.rrn ?? null, who.user.id, formatShortName(who.user.lastName ? who.user : toAccount(who.user)), target.hostUserId ?? null, basis?.ref ?? null, basis?.returnId ?? null]
      )
    ).rows[0]
    // повернення на картку — у «Журнал дій» (важливе): хто, скільки, за чим
    if (basis) {
      await client.query(
        'INSERT INTO journal (network_id, store_id, user_id, user_name, kind, text, important) VALUES ($1, $2, $3, $4, $5, $6, true)',
        [entry.network.id, entry.storeId ?? null, who.user.id, row.user_name, 'sale', `Повернення на картку через термінал ${amount.toFixed(2).replace('.', ',')} ₴ (${basis.label})`]
      )
    }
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

/* ---------- повернення з термінала цього комп’ютера (програма для Windows) ---------- */

/**
 * Термінал підключено прямо до програми (не з телефона): гроші повертає сам комп’ютер, але дозвіл, RRN і межу суми
 * дає сервер — як для телефона (refundBasis; власник 2026-12-12). Повернення пишеться в «Журнал дій».
 * POST /api/terminal/local-refund { id, networkId, storeId, registrarId?, amount, receiptId | purchaseRrn } → { id, rrn, state }
 */
export async function localRefund(who, body) {
  const id = str(body?.id)
  if (!ID_RE.test(id)) throw new ApiError(400, 'Неправильна операція')
  const amount = Math.round(Number(body?.amount) * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) throw new ApiError(400, 'Неправильна сума')
  // той самий запит ще раз (обрив зв’язку) — той самий дозвіл
  const again = (await pool.query('SELECT * FROM terminal_jobs WHERE id = $1', [id])).rows[0]
  if (again) {
    if (again.user_id !== who.user.id || again.host_id !== 'local') throw new ApiError(403, 'Немає доступу', { code: 'FORBIDDEN' })
    return { id, rrn: again.rrn, state: again.state }
  }
  const { network, storeId } = await saleNetwork(who, body, refundRules('refund', body))
  const first = await refundBasis(network, who.user, body, amount)
  const client = await pool.connect()
  try {
    await client.query('BEGIN')
    // два повернення за тим самим чеком одночасно — по черзі: друге бачить, що перше вже забрало
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`refund:${network.id}:${first.ref}`])
    const basis = await refundBasis(network, who.user, body, amount, client)
    const userName = formatShortName(who.user.lastName ? who.user : toAccount(who.user))
    await client.query(
      `INSERT INTO terminal_jobs (id, network_id, store_id, registrar_id, terminal_key, host_id, kind, amount, rrn, state, user_id, user_name, refund_of, return_id)
       VALUES ($1, $2, $3, $4, $5, 'local', 'refund', $6, $7, 'running', $8, $9, $10, $11)`,
      [id, network.id, storeId, str(body?.registrarId, 100) || 'local', `local:${id}`, amount, basis.rrn, who.user.id, userName, basis.ref, basis.returnId ?? null]
    )
    await client.query(
      'INSERT INTO journal (network_id, store_id, user_id, user_name, kind, text, important) VALUES ($1, $2, $3, $4, $5, $6, true)',
      [network.id, storeId, who.user.id, userName, 'sale', `Повернення на картку через термінал ${amount.toFixed(2).replace('.', ',')} ₴ (${basis.label})`]
    )
    await client.query('COMMIT')
    return { id, rrn: basis.rrn, state: 'running' }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {})
    throw err
  } finally {
    client.release()
  }
}

/**
 * POST /api/terminal/local-refund/done { id, approved, card? } — підсумок з термінала. Не пройшло — сума знову доступна;
 * невідомо (обрив посеред операції) — не повідомляємо: сума лишається зайнятою, щоб не повернути двічі.
 */
export async function localRefundDone(who, body) {
  const row = (await pool.query("SELECT * FROM terminal_jobs WHERE id = $1 AND host_id = 'local'", [str(body?.id)])).rows[0]
  if (!row || row.user_id !== who.user.id) throw new ApiError(404, 'Повернення не знайдено', { code: 'NOT_FOUND' })
  const card = body?.approved && body?.card && typeof body.card === 'object' ? { rrn: str(body.card.rrn, 40), authCode: str(body.card.authCode, 40), pan: str(body.card.pan, 40) } : null
  await pool.query("UPDATE terminal_jobs SET state = $2, result = $3, updated_at = now() WHERE id = $1 AND state = 'running'", [
    row.id,
    body?.approved ? 'approved' : 'failed',
    body?.approved ? JSON.stringify({ card }) : null,
  ])
  return { ok: true }
}

/**
 * POST /api/terminal/local-paid { id, networkId, storeId, amount, card } — оплата пройшла на терміналі цього комп’ютера:
 * запис для повернення без чека (refundBasis purchaseRrn), як оплати з телефона. Повтор безпечний.
 */
export async function localPaid(who, body) {
  const id = str(body?.id)
  if (!ID_RE.test(id)) throw new ApiError(400, 'Неправильна операція')
  const amount = Math.round(Number(body?.amount) * 100) / 100
  if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) throw new ApiError(400, 'Неправильна сума')
  const rrn = str(body?.card?.rrn, 40)
  if (!rrn) throw new ApiError(400, 'Немає RRN оплати')
  const { network, storeId } = await saleNetwork(who, body, ['sell'])
  const card = { rrn, authCode: str(body?.card?.authCode, 40), pan: str(body?.card?.pan, 40) }
  await pool.query(
    `INSERT INTO terminal_jobs (id, network_id, store_id, registrar_id, terminal_key, host_id, kind, amount, state, result, user_id, user_name)
     VALUES ($1, $2, $3, 'local', $4, 'local', 'purchase', $5, 'approved', $6, $7, $8) ON CONFLICT (id) DO NOTHING`,
    [id, network.id, storeId, `local:${id}`, amount, JSON.stringify({ card }), who.user.id, formatShortName(who.user.lastName ? who.user : toAccount(who.user))]
  )
  return { ok: true }
}
