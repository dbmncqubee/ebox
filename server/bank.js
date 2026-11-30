/**
 * Виписки банків (повернуто 2026-11-30, рішення власника: «у ДПС потрапляють і чеки, і перекази на рахунок — показувати
 * повну суму»). Повний дохід ФОП = Z-звіти ДПС (чеки: готівка й картка) + надходження на рахунок БЕЗ чека — їх рахує цей модуль.
 *
 * Шляхи, від зручного до запасного:
 *   API банку (server/bank-connectors.js: ПриватБанк «Автоклієнт») — токен вставляє сама людина-ФОП у своєму акаунті, сервер
 *     тримає його ЗАШИФРОВАНИМ (AES-256-GCM, ключ — з KEP_SECRET, окрема «сіль» ebox-bank) і сам забирає операції у фоні;
 *   файл виписки будь-якого банку (1С «обмін з клієнт-банком», Excel, CSV) — POST /api/bank/import.
 * Усе зводиться до одного виду операції (bank_tx; таблиці — server/db.js): рахунок, дата, сума (+ надходження, − списання),
 * контрагент (назва, IBAN, ЄДРПОУ/РНОКПП), призначення. Повтор тієї самої операції (з API і з файлу) — один запис (tx_key).
 * Чи це дохід — classify() на льоту (правило людини → свої рахунки → бюджет → внесення готівки з каси → еквайринг →
 * позика / повернення → дохід): те, що вже в чеках (еквайринг, готівка з каси), удруге не рахуємо.
 *
 * Покриття: для кожного рахунку — з якої по яку дату виписка повна (API — від syncFrom до останньої синхронізації,
 * файл — період файлу); «дірки» показуємо, щоб людина додала виписку.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto'

import * as XLSX from 'xlsx'

import { ApiError } from './auth.js'
import { pool } from './db.js'
import { CONNECTORS } from './bank-connectors.js'

const SECRET = process.env.KEP_SECRET || ''
const KEY = SECRET ? createHash('sha256').update(`ebox-bank:${SECRET}`).digest() : null

function requireStorage() {
  if (!KEY) throw new ApiError(503, 'Сховище токенів банку на сервері не налаштоване', { code: 'BANK_STORAGE_OFF' })
}
function seal(userId, value) {
  const iv = randomBytes(12)
  const cipher = createCipheriv('aes-256-gcm', KEY, iv)
  cipher.setAAD(Buffer.from(`bank:${userId}`))
  const body = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), body]).toString('base64')
}
function open(userId, text) {
  const raw = Buffer.from(text, 'base64')
  const decipher = createDecipheriv('aes-256-gcm', KEY, raw.subarray(0, 12))
  decipher.setAAD(Buffer.from(`bank:${userId}`))
  decipher.setAuthTag(raw.subarray(12, 28))
  return JSON.parse(Buffer.concat([decipher.update(raw.subarray(28)), decipher.final()]).toString('utf8'))
}

/* ---------- класифікація ---------- */

export const KINDS = {
  income: 'Дохід',
  acquiring: 'Еквайринг (вже в чеках ПРРО)',
  cash: 'Готівка з каси (вже в чеках ПРРО)',
  own: 'Свої кошти',
  refund: 'Повернення',
  loan: 'Позика / кредит',
  budget: 'Податки й ЄСВ',
  expense: 'Витрата',
  other: 'Не дохід',
}
// рахунки казначейства (бюджет): UAxx 899998 …
const TREASURY = /^UA\d{2}899998/i
const ACQUIRING = /еквайр|acquir|відшкод\S*\s+(за|по)\s+(операці|торг|карт|pos)|торгов\S* еквайр|pos[- ]?термін|за операції з (платіжними )?карт|liqpay|wayforpay|fondy|portmone|platon|monopay|plata by mono|ipay\b|interkassa|easypay.*еквайр|зарахування.*карт\S* операці/i
const REFUND = /поверн|refund|сторн/i
const LOAN = /кредит|позик|позика|loan|овердрафт|транш/i
// внесення виторгу готівкою на свій рахунок — ці гроші вже в Z-звітах (готівка), удруге не дохід
const CASH_IN = /внес\S*\s+(готівк|виторг|торгов\S* виручк)|внесок\s+готівк|інкасац|здача\s+виручк|зарахування\s+(готівк|виторг)|cash\s*(deposit|in)\b|поповнення\s+готівкою/i
const OWN = /власн\S* кошт|переказ\s+(власних|між\s+(своїми|власними))|поповнення\s+(власного|свого)\s+рахунк|own funds|зарахування\s+власн/i

const norm = (s) => String(s ?? '').trim()
const ruleKeys = (tx) => [tx.counter_code && `code:${tx.counter_code}`, tx.counter_iban && `iban:${tx.counter_iban.toUpperCase()}`].filter(Boolean)

/** Вид операції: rules — Map(match → kind), own — { ibans: Set, codes: Set }. */
export function classify(tx, { rules, own }) {
  for (const key of ruleKeys(tx)) if (rules.has(key)) return rules.get(key)
  const amount = Number(tx.amount)
  const iban = norm(tx.counter_iban).toUpperCase()
  const purpose = norm(tx.purpose)
  if (amount < 0) return TREASURY.test(iban) ? 'budget' : 'expense'
  if ((iban && own.ibans.has(iban)) || (tx.counter_code && own.codes.has(norm(tx.counter_code))) || OWN.test(purpose)) return 'own'
  if (CASH_IN.test(purpose)) return 'cash'
  if (ACQUIRING.test(purpose)) return 'acquiring'
  if (LOAN.test(purpose)) return 'loan'
  if (REFUND.test(purpose)) return 'refund'
  return 'income'
}

/* ---------- збереження операцій ---------- */

/** Ключ операції: id банку, якщо є; інакше — відбиток (рахунок, день, сума, контрагент, призначення, № за порядком). */
function txKey(t, seen) {
  if (t.bankId) return `${t.account}|${t.bankId}`
  const base = createHash('sha1')
    .update([t.account, t.at.slice(0, 10), Number(t.amount).toFixed(2), norm(t.counterIban).toUpperCase(), norm(t.purpose).toLowerCase().replace(/\s+/g, ' ')].join('|'))
    .digest('hex')
  const n = (seen.get(base) ?? 0) + 1
  seen.set(base, n)
  return `h:${base}:${n}`
}

/** Записати операції (нормалізовані: { account, bankId?, at ISO, amount, currency, counterName, counterIban, counterCode, purpose }). */
export async function saveTransactions(userId, linkId, list) {
  const seen = new Map()
  let added = 0
  for (const t of list) {
    if (!t.account || !t.at || !Number.isFinite(Number(t.amount))) continue
    const { rowCount } = await pool.query(
      `INSERT INTO bank_tx (user_id, tx_key, link_id, account, at, amount, currency, counter_name, counter_iban, counter_code, purpose)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (user_id, tx_key) DO NOTHING`,
      [userId, txKey(t, seen), linkId, t.account.toUpperCase(), t.at, Number(t.amount), t.currency || 'UAH', norm(t.counterName) || null, norm(t.counterIban).toUpperCase() || null, norm(t.counterCode) || null, norm(t.purpose) || null]
    )
    added += rowCount
  }
  return added
}

/* ---------- підключення ---------- */

const publicLink = (row) => ({
  id: row.id,
  bank: row.bank,
  name: CONNECTORS[row.bank]?.name ?? row.info?.bankName ?? 'Файл виписки',
  accounts: (row.info?.accounts ?? []).map((a) => ({ iban: a.iban, currency: a.currency ?? 'UAH', name: a.name ?? null, from: a.from ?? null, to: a.to ?? null })),
  syncedAt: row.synced_at,
  error: row.sync_error,
  api: Boolean(CONNECTORS[row.bank]),
})

/** GET /api/bank → { links, banks: [{ id, name, help }], storage } */
export async function bankLinks({ user }) {
  const { rows } = await pool.query('SELECT * FROM bank_links WHERE user_id = $1 ORDER BY created_at', [user.id])
  return {
    links: rows.map(publicLink),
    banks: Object.values(CONNECTORS).map((c) => ({ id: c.id, name: c.name, help: c.help })),
    storage: Boolean(KEY),
  }
}

/** POST /api/bank/connect { bank, token } — перевірити токен (рахунки), зберегти зашифрованим, почати синхронізацію. */
export async function bankConnect({ user }, body) {
  requireStorage()
  const connector = CONNECTORS[body?.bank]
  if (!connector) throw new ApiError(400, 'Невідомий банк')
  const token = String(body?.token ?? '').trim()
  if (token.length < 8 || token.length > 4096) throw new ApiError(400, 'Вставте токен з інтернет-банку', { field: 'token' })
  let accounts
  try {
    accounts = await connector.accounts(token)
  } catch (error) {
    throw new ApiError(400, error?.message || 'Банк не прийняв токен', { code: 'BANK_TOKEN', field: 'token' })
  }
  if (!accounts.length) throw new ApiError(400, 'За цим токеном банк не показав жодного рахунку ФОП', { code: 'BANK_NO_ACCOUNTS', field: 'token' })
  const id = randomUUID()
  const info = { accounts: accounts.map((a) => ({ ...a, from: null, to: null })) }
  await pool.query('INSERT INTO bank_links (id, user_id, bank, info, secret) VALUES ($1, $2, $3, $4, $5)', [id, user.id, connector.id, info, seal(user.id, { token })])
  queueSync(id)
  const { rows } = await pool.query('SELECT * FROM bank_links WHERE id = $1', [id])
  return { link: publicLink(rows[0]) }
}

/** POST /api/bank/delete { id } — прибрати підключення (токен) і його операції. */
export async function bankDelete({ user }, body) {
  const { rows } = await pool.query('DELETE FROM bank_links WHERE id = $1 AND user_id = $2 RETURNING id', [String(body?.id ?? ''), user.id])
  if (rows[0]) await pool.query('DELETE FROM bank_tx WHERE user_id = $1 AND link_id = $2', [user.id, rows[0].id])
  return { ok: true }
}

/** POST /api/bank/rule { match: 'code:…' | 'iban:…', kind } — «від цього відправника — завжди …»; kind null — прибрати. */
export async function bankRule({ user }, body) {
  const match = String(body?.match ?? '')
  if (!/^(code|iban):[\w-]{4,40}$/.test(match)) throw new ApiError(400, 'Невідомий відправник')
  if (body?.kind == null) await pool.query('DELETE FROM bank_rules WHERE user_id = $1 AND match = $2', [user.id, match])
  else {
    if (!KINDS[body.kind]) throw new ApiError(400, 'Невідомий вид')
    await pool.query('INSERT INTO bank_rules (user_id, match, kind) VALUES ($1, $2, $3) ON CONFLICT (user_id, match) DO UPDATE SET kind = EXCLUDED.kind', [user.id, match, body.kind])
  }
  return { ok: true }
}

/* ---------- синхронізація з банком (фон) ---------- */

// з якої дати брати виписку: 1 січня минулого року (річна декларація подається до березня)
const syncStart = () => `${new Date().getFullYear() - 1}-01-01`
const running = new Map() // linkId → Promise

export function queueSync(linkId) {
  if (running.has(linkId)) return running.get(linkId)
  const job = syncLink(linkId)
    .catch((error) => console.warn('[bank] синхронізація', linkId, error?.message))
    .finally(() => running.delete(linkId))
  running.set(linkId, job)
  return job
}

async function syncLink(linkId) {
  const { rows } = await pool.query('SELECT * FROM bank_links WHERE id = $1', [linkId])
  const link = rows[0]
  const connector = CONNECTORS[link?.bank]
  if (!link || !connector || !link.secret) return
  const { token } = open(link.user_id, link.secret)
  const accounts = link.info?.accounts ?? []
  const today = new Date().toISOString().slice(0, 10)
  try {
    for (const acc of accounts) {
      // з останньої дати (з запасом 3 дні — пізні проводки) або з початку
      const from = acc.to ? new Date(Date.parse(acc.to) - 3 * 86400000).toISOString().slice(0, 10) : syncStart()
      const list = await connector.transactions(token, acc, from, today)
      await saveTransactions(link.user_id, link.id, list)
      acc.from = acc.from ?? syncStart()
      acc.to = today
      await pool.query('UPDATE bank_links SET info = $2, synced_at = now(), sync_error = NULL WHERE id = $1', [link.id, { ...link.info, accounts }])
    }
  } catch (error) {
    await pool.query('UPDATE bank_links SET sync_error = $2 WHERE id = $1', [link.id, String(error?.message ?? error).slice(0, 300)])
    throw error
  }
}

/** Фонова синхронізація всіх підключень — раз на 6 год (і через хвилину після запуску). */
export function startBankSync() {
  if (!KEY) return
  const run = async () => {
    const { rows } = await pool.query("SELECT id FROM bank_links WHERE secret IS NOT NULL AND (synced_at IS NULL OR synced_at < now() - interval '5 hours')")
    for (const r of rows) await queueSync(r.id)
  }
  setTimeout(() => run().catch(() => {}), 60 * 1000).unref?.()
  setInterval(() => run().catch(() => {}), 6 * 60 * 60 * 1000).unref?.()
}

/** POST /api/bank/sync { id? } — синхронізувати зараз (чекаємо до 25 с, далі — у фоні). */
export async function bankSync({ user }, body) {
  const { rows } = await pool.query('SELECT id FROM bank_links WHERE user_id = $1 AND secret IS NOT NULL' + (body?.id ? ' AND id = $2' : ''), body?.id ? [user.id, String(body.id)] : [user.id])
  const jobs = rows.map((r) => queueSync(r.id))
  await Promise.race([Promise.all(jobs), new Promise((resolve) => setTimeout(resolve, 25_000))])
  return bankLinks({ user })
}

/* ---------- файл виписки ---------- */

const num = (v) => {
  if (typeof v === 'number') return v
  const s = String(v ?? '').replace(/\s| /g, '').replace(/,(\d{1,2})$/, '.$1').replace(/,/g, '')
  const n = Number(s)
  return Number.isFinite(n) ? n : NaN
}
/** «31.12.2025», «31.12.2025 14:05», «2025-12-31…», число Excel → ISO (київський полудень, щоб не зсунути день). */
function dateOf(v) {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return new Date(Date.UTC(v.getFullYear(), v.getMonth(), v.getDate(), 10)).toISOString()
  if (typeof v === 'number' && v > 20000 && v < 80000) return new Date(Math.round((v - 25569) * 86400000) + 10 * 3600000).toISOString()
  const s = String(v ?? '').trim()
  let m = s.match(/^(\d{2})[./](\d{2})[./](\d{4})/)
  if (m) return `${m[3]}-${m[2]}-${m[1]}T10:00:00.000Z`
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/)
  if (m) return `${m[1]}-${m[2]}-${m[3]}T10:00:00.000Z`
  return null
}

/** 1С «обмін з клієнт-банком» (Windows-1251, ключі російською або українською). */
export function parse1C(text) {
  if (!/^\s*1CClientBankExchange/i.test(text)) return null
  const field = (block, ...keys) => {
    for (const k of keys) {
      const m = block.match(new RegExp(`^${k}=(.*)$`, 'mi'))
      if (m) return m[1].trim()
    }
    return ''
  }
  const head = text.split(/СекцияДокумент|СекціяДокумент/i)[0]
  const accounts = [...head.matchAll(/^(?:РасчСчет|РозрРахунок)=(.+)$/gim)].map((m) => m[1].trim().toUpperCase())
  const period = { from: dateOf(field(head, 'ДатаНачала', 'ДатаПочатку')), to: dateOf(field(head, 'ДатаКонца', 'ДатаКінця')) }
  const out = []
  for (const block of text.split(/^(?:СекцияДокумент|СекціяДокумент)=.*$/gim).slice(1)) {
    const doc = block.split(/^(?:КонецДокумента|КінецьДокумента)/im)[0]
    const payerAcc = field(doc, 'ПлательщикСчет', 'ПлатникРахунок', 'ПлательщикРасчСчет').toUpperCase()
    const recvAcc = field(doc, 'ПолучательСчет', 'ОтримувачРахунок', 'ПолучательРасчСчет').toUpperCase()
    const sum = num(field(doc, 'Сумма', 'Сума'))
    // своє — той рахунок, що є в заголовку; надходження — коли ми отримувач
    const incoming = accounts.includes(recvAcc) || (!accounts.includes(payerAcc) && Boolean(field(doc, 'ДатаПоступило', 'ДатаНадійшло')))
    const account = incoming ? recvAcc : payerAcc
    if (!account || !Number.isFinite(sum)) continue
    out.push({
      account,
      bankId: field(doc, 'Номер') ? `${field(doc, 'Номер')}:${field(doc, 'Дата')}:${sum}` : null,
      at: dateOf(field(doc, incoming ? 'ДатаПоступило' : 'ДатаСписано', incoming ? 'ДатаНадійшло' : 'ДатаСписано') || field(doc, 'Дата')),
      amount: incoming ? sum : -sum,
      currency: 'UAH',
      counterName: incoming ? field(doc, 'Плательщик', 'Плательщик1', 'Платник') : field(doc, 'Получатель', 'Получатель1', 'Отримувач'),
      counterIban: incoming ? payerAcc : recvAcc,
      counterCode: incoming ? field(doc, 'ПлательщикИНН', 'ПлательщикОКПО', 'ПлатникКод') : field(doc, 'ПолучательИНН', 'ПолучательОКПО', 'ОтримувачКод'),
      purpose: field(doc, 'НазначениеПлатежа', 'ПризначенняПлатежу'),
    })
  }
  return { transactions: out, accounts: [...new Set(out.map((t) => t.account))], period }
}

/** Таблиця (Excel / CSV) → операції за назвами стовпців (дата, сума або дебет/кредит, контрагент, IBAN, код, призначення). */
export function parseTable(rows, ownIban = null) {
  const find = (header, re) => header.findIndex((h) => re.test(String(h ?? '').toLowerCase()))
  // рядок заголовка — перший, де є «дата» і «сума/кредит»
  const hi = rows.findIndex((r) => r.some((c) => /дата/i.test(String(c ?? ''))) && r.some((c) => /сум|кредит|надходж|amount/i.test(String(c ?? ''))))
  if (hi < 0) return null
  const h = rows[hi]
  const col = {
    date: find(h, /^дата( операції| проводки| документа)?$|^дата\b/),
    credit: find(h, /кредит|надходж|зарахов|прихід/),
    debit: find(h, /дебет|списан|видаток|витрат/),
    amount: find(h, /^сума|сумма|amount/),
    name: find(h, /контрагент|кореспондент|корреспондент|платник|отримувач|найменування/),
    iban: find(h, /iban|рахунок контрагента|рахунок кореспондента|счет корр|рахунок/),
    code: find(h, /єдрпоу|едрпоу|рнокпп|іпн|инн|код контрагента|код кореспондента/),
    purpose: find(h, /призначення|назначение|опис|деталі|коментар/),
    account: find(h, /наш рахунок|ваш рахунок|рахунок клієнта/),
    // валюта операції (валютний рахунок ФОП): дохід — у гривнях за курсом НБУ на день (incomeOf)
    currency: find(h, /^валюта|currency|^ccy$/),
  }
  if (col.date < 0 || (col.amount < 0 && col.credit < 0)) return null
  const out = []
  for (const r of rows.slice(hi + 1)) {
    const at = dateOf(r[col.date])
    if (!at) continue
    let amount = NaN
    if (col.credit >= 0 || col.debit >= 0) {
      const c = col.credit >= 0 ? num(r[col.credit]) : NaN
      const d = col.debit >= 0 ? num(r[col.debit]) : NaN
      amount = Number.isFinite(c) && c !== 0 ? Math.abs(c) : Number.isFinite(d) && d !== 0 ? -Math.abs(d) : NaN
    }
    if (!Number.isFinite(amount) && col.amount >= 0) amount = num(r[col.amount])
    if (!Number.isFinite(amount) || amount === 0) continue
    out.push({
      account: String((col.account >= 0 && r[col.account]) || ownIban || '').toUpperCase(),
      at,
      amount,
      currency: col.currency >= 0 && String(r[col.currency] ?? '').trim() ? String(r[col.currency]).trim().toUpperCase().slice(0, 3) : 'UAH',
      counterName: col.name >= 0 ? r[col.name] : '',
      counterIban: col.iban >= 0 && col.iban !== col.account ? r[col.iban] : '',
      counterCode: col.code >= 0 ? String(r[col.code] ?? '').replace(/\D/g, '') : '',
      purpose: col.purpose >= 0 ? r[col.purpose] : '',
    })
  }
  return { transactions: out }
}

/**
 * POST /api/bank/import { fileName, base64, account? } — файл виписки будь-якого банку.
 * account — IBAN рахунку, якщо в самому файлі його немає (Excel / CSV). → { added, accounts, period }
 */
export async function bankImport({ user }, body) {
  const bytes = Buffer.from(String(body?.base64 ?? ''), 'base64')
  if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new ApiError(400, 'Немає файлу виписки або він завеликий (до 15 МБ)')
  const name = String(body?.fileName ?? 'виписка').slice(0, 120)
  const ownIban = String(body?.account ?? '').replace(/\s/g, '').toUpperCase() || null
  let parsed = null
  const head = bytes.subarray(0, 64).toString('latin1')
  if (/1CClientBankExchange/i.test(head)) {
    const utf = bytes.toString('utf8')
    parsed = parse1C(/Кодировка=Windows|Кодування=Windows/i.test(new TextDecoder('windows-1251').decode(bytes.subarray(0, 400))) || utf.includes('�') ? new TextDecoder('windows-1251').decode(bytes) : utf)
  } else {
    let wb
    try {
      // xlsx (PK…) і xls (D0 CF…) — як є; текст (CSV) — самі: UTF-8 чи Windows-1251, роздільник «;» чи «,»
      const binary = (bytes[0] === 0x50 && bytes[1] === 0x4b) || (bytes[0] === 0xd0 && bytes[1] === 0xcf)
      if (binary) wb = XLSX.read(bytes, { type: 'buffer', cellDates: true })
      else {
        const utf = new TextDecoder('utf-8', { fatal: false }).decode(bytes).replace(/^﻿/, '')
        const text = utf.includes('�') ? new TextDecoder('windows-1251').decode(bytes) : utf
        const first = text.split(/\r?\n/)[0] ?? ''
        const FS = (first.match(/;/g)?.length ?? 0) >= (first.match(/,/g)?.length ?? 0) ? ';' : first.includes('\t') ? '\t' : ','
        wb = XLSX.read(text, { type: 'string', FS, raw: true })
      }
    } catch {
      throw new ApiError(400, 'Не вдалося прочитати файл. Підходить виписка у форматі 1С (txt), Excel або CSV.')
    }
    for (const sheetName of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sheetName], { header: 1, raw: true, defval: '' })
      parsed = parseTable(rows, ownIban)
      if (parsed?.transactions.length) break
    }
  }
  if (!parsed?.transactions.length) throw new ApiError(400, 'У файлі не знайдено операцій. Підходить виписка у форматі 1С (txt), Excel або CSV зі стовпцями «Дата» і «Сума» (або «Кредит» / «Дебет»).')
  if (parsed.transactions.some((t) => !t.account)) throw new ApiError(400, 'У файлі немає номера рахунку — вкажіть IBAN рахунку, за який ця виписка', { code: 'BANK_NEED_ACCOUNT', field: 'account' })
  const dates = parsed.transactions.map((t) => t.at).sort()
  const period = { from: (parsed.period?.from ?? dates[0]).slice(0, 10), to: (parsed.period?.to ?? dates.at(-1)).slice(0, 10) }
  const accounts = [...new Set(parsed.transactions.map((t) => t.account))]
  // підключення «файл» на кожен рахунок: покриття — об’єднання періодів завантажених файлів
  const linkIds = new Map()
  for (const iban of accounts) {
    const { rows } = await pool.query("SELECT * FROM bank_links WHERE user_id = $1 AND bank = 'file' AND info->'accounts'->0->>'iban' = $2", [user.id, iban])
    let link = rows[0]
    if (!link) {
      const id = randomUUID()
      await pool.query("INSERT INTO bank_links (id, user_id, bank, info) VALUES ($1, $2, 'file', $3)", [id, user.id, { bankName: 'Файл виписки', accounts: [{ iban, currency: 'UAH', ranges: [] }] }])
      link = { id, info: { bankName: 'Файл виписки', accounts: [{ iban, currency: 'UAH', ranges: [] }] } }
    }
    const acc = link.info.accounts[0]
    acc.ranges = mergeRanges([...(acc.ranges ?? []), period])
    acc.from = acc.ranges[0]?.from ?? null
    acc.to = acc.ranges.at(-1)?.to ?? null
    acc.fileName = name
    await pool.query('UPDATE bank_links SET info = $2, synced_at = now() WHERE id = $1', [link.id, link.info])
    linkIds.set(iban, link.id)
  }
  let added = 0
  for (const iban of accounts) added += await saveTransactions(user.id, linkIds.get(iban), parsed.transactions.filter((t) => t.account === iban))
  return { added, total: parsed.transactions.length, accounts, period }
}

/** Періоди { from, to } (дати 'YYYY-MM-DD') → злиті, без перекриттів (сусідні дні — разом). */
export function mergeRanges(list) {
  const sorted = list.filter((r) => r?.from && r?.to).sort((a, b) => a.from.localeCompare(b.from))
  const out = []
  for (const r of sorted) {
    const last = out.at(-1)
    const next = last && new Date(Date.parse(last.to) + 86400000).toISOString().slice(0, 10)
    if (last && r.from <= next) last.to = r.to > last.to ? r.to : last.to
    else out.push({ ...r })
  }
  return out
}

/* ---------- курс НБУ ---------- */

const NBU = process.env.NBU_API_BASE || 'https://bank.gov.ua'
const ISO_NUM = { 840: 'USD', 978: 'EUR', 985: 'PLN', 826: 'GBP', 756: 'CHF', 203: 'CZK', 124: 'CAD' }
/** Код валюти літерами: «USD», «840» → «USD»; гривня — «UAH». */
const currencyCode = (c) => {
  const s = String(c ?? 'UAH').trim().toUpperCase()
  return ISO_NUM[s] ?? (s === '980' || s === 'ГРН' ? 'UAH' : s)
}
/** День за Києвом «YYYY-MM-DD» для моменту операції. */
const kyivDay = (at) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Kyiv' }).format(new Date(at))

/**
 * Офіційний курс НБУ валюти на день (гривень за 1 одиницю) або null, якщо НБУ не відповів. Валютний дохід ФОП — у гривнях
 * за курсом НБУ на дату надходження (п. 292.15 ПКУ). Кеш — таблиця nbu_rates.
 */
export async function nbuRate(code, day) {
  const { rows } = await pool.query('SELECT rate::float AS rate FROM nbu_rates WHERE code = $1 AND day = $2', [code, day])
  if (rows[0]) return rows[0].rate
  try {
    const res = await fetch(`${NBU}/NBUStatService/v1/statdirectory/exchange?valcode=${encodeURIComponent(code)}&date=${day.replace(/-/g, '')}&json`, { signal: AbortSignal.timeout(10_000) })
    const list = res.ok ? await res.json() : []
    const rate = Number(list?.[0]?.rate)
    if (!(rate > 0)) return null
    await pool.query('INSERT INTO nbu_rates (code, day, rate) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING', [code, day, rate])
    return rate
  } catch {
    return null
  }
}

/* ---------- дохід за період ---------- */

/**
 * POST /api/bank/income { from, to } (дати 'YYYY-MM-DD', to — не включно) →
 * { connected, totals: { kind → сума }, income, items: [операції доходу й сумнівні], gaps: [{ iban, bank, from, to }] }
 */
export async function bankIncome({ user }, body) {
  const from = String(body?.from ?? '').slice(0, 10)
  const to = String(body?.to ?? '').slice(0, 10)
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new ApiError(400, 'Потрібен період')
  return incomeOf(user.id, { from, to, tin: body?.tin, all: Boolean(body?.all) })
}

/**
 * Дохід на рахунок людини за [from, to) — для «ФОП мережі» (ліміт: чеки + рахунок) і «Звітів». Лише сервер; людині-ФОП
 * мережа показує тільки суму, саму виписку бачить лише вона. tin — її РНОКПП (свої перекази не дохід).
 */
export async function incomeOf(userId, { from, to, tin, all = false }) {
  const { rows: links } = await pool.query('SELECT * FROM bank_links WHERE user_id = $1', [userId])
  const { rows: ruleRows } = await pool.query('SELECT match, kind FROM bank_rules WHERE user_id = $1', [userId])
  const own = { ibans: new Set(), codes: new Set([String(tin ?? '').trim()].filter(Boolean)) }
  for (const l of links) for (const a of l.info?.accounts ?? []) a.iban && own.ibans.add(String(a.iban).toUpperCase())
  const ctx = { rules: new Map(ruleRows.map((r) => [r.match, r.kind])), own }
  const { rows } = await pool.query(
    `SELECT tx_key, link_id, account, at, amount::float AS amount, currency, counter_name, counter_iban, counter_code, purpose
     FROM bank_tx WHERE user_id = $1 AND at >= $2 AND at < $3 ORDER BY at`,
    [userId, `${from}T00:00:00+02:00`, `${to}T00:00:00+02:00`]
  )
  const totals = Object.fromEntries(Object.keys(KINDS).map((k) => [k, 0]))
  const items = []
  let noRate = 0
  for (const t of rows) {
    // валюта — у гривні за курсом НБУ на день надходження; курсу немає (НБУ не відповів) — не рахуємо, кажемо скільки таких
    const currency = currencyCode(t.currency)
    let uah = t.amount
    let rate = null
    if (currency !== 'UAH') {
      rate = await nbuRate(currency, kyivDay(t.at))
      if (!rate) {
        noRate++
        continue
      }
      uah = Math.round(t.amount * rate * 100) / 100
    }
    const kind = classify(t, ctx)
    totals[kind] = Math.round((totals[kind] + Math.abs(uah)) * 100) / 100
    // для декларації — лише надходження; для виписки у «Звітах» (all) — усі операції
    if (t.amount > 0 || all) {
      items.push({
        key: t.tx_key, at: t.at, amount: uah, account: t.account, name: t.counter_name, iban: t.counter_iban, code: t.counter_code, purpose: t.purpose, kind, ruleKey: ruleKeys(t)[0] ?? null,
        ...(rate ? { currency, original: t.amount, rate } : {}),
      })
    }
  }
  // «дірки»: рахунки, за які виписка не покриває весь період
  // останній день періоду, але не пізніше сьогодні (поточний місяць / рік ще не закінчився — виписки «наперед» не буває)
  const lastDay = new Date(Date.parse(to) - 86400000).toISOString().slice(0, 10)
  const today = new Date().toISOString().slice(0, 10)
  const end = lastDay < today ? lastDay : today
  const gaps = []
  for (const l of links) {
    for (const a of l.info?.accounts ?? []) {
      const ranges = a.ranges ?? (a.from && a.to ? [{ from: a.from, to: a.to }] : [])
      const covered = ranges.some((r) => r.from <= from && r.to >= end)
      if (!covered) gaps.push({ iban: a.iban, bank: publicLink(l).name, api: Boolean(CONNECTORS[l.bank]), from: ranges[0]?.from ?? null, to: ranges.at(-1)?.to ?? null, error: l.sync_error ?? null })
    }
  }
  return { connected: links.length > 0, totals, income: totals.income, items, gaps, noRate }
}
