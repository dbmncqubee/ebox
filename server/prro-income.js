/**
 * Дохід ФОП для декларації — з ОФІЦІЙНИХ фіскальних даних ДПС, а не з продажів EBox: Z-звіти УСІХ ПРРО платника
 * (каси EBox, ПРРО в терміналі банку, інші програми). Фіскальний сервер ДПС (fs.tax.gov.ua/fs/cmd), ключ власника,
 * лише читання:
 *   Objects                                   → господарські одиниці й каси (NumFiscal) платника;
 *   Shifts { NumFiscal, From, To }            → зміни каси за період (по місяцях);
 *   Documents { NumFiscal, ShiftId }          → документи зміни; Z-звіт — DocClass «ZRep»;
 *   ZRep { RegistrarNumFiscal, NumFiscal }    → підписаний Z-звіт (XML ZREP: ZREPREALIZ/SUM, ZREPRETURN/SUM);
 *   TransactionsRegistrarState / LastShiftTotals — відкрита зміна (ще без Z-звіту).
 * Закриті зміни кешуються в dps_zreps; один запит працює до ~20 с і каже, чи все пораховано (done) — клієнт
 * питає ще раз, доки done. Тестові Z-звіти (TESTING) у дохід не йдуть.
 */
import { randomUUID } from 'node:crypto'

import { extractXml } from '../src/lib/fiscal/codec.js'
import { ApiError } from './auth.js'
import { loadNetwork, pool } from './db.js'
import { DPS_BASE } from './fiscal/transport.js'
import { materialFromStored, signData } from './fiscal/signer.js'
import { loadKepForSigning } from './kep.js'

const BUDGET_MS = 20_000
// ДПС НЕ приймає кілька запитів одним ключом одночасно («Наразі триває обробка іншого запиту», лог 2026-11-18) —
// тому по одному; усі команди одного РНОКПП ідуть однією чергою (lane), навіть із різних запитів до EBox
const LIMIT = 1
const BUSY = /обробка іншого запиту/i
const lanes = new Map()
/** fn — після всіх попередніх у черзі key. */
function inLane(key, fn) {
  const run = (lanes.get(key) ?? Promise.resolve()).catch(() => {}).then(fn)
  const tail = run.catch(() => {})
  lanes.set(key, tail)
  tail.then(() => lanes.get(key) === tail && lanes.delete(key))
  return run
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

/** Виконати fn для кожного елемента, не більше limit одночасно. */
async function inParallel(items, limit, fn) {
  let next = 0
  const worker = async () => {
    while (next < items.length) await fn(items[next++])
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
}
const TIMEOUT_MS = 20_000
// перевірки з тестовою ДПС (scripts/server-fops-selftest.mjs): команди без підпису — ЛИШЕ коли ДПС на localhost (як server/cash.js)
const UNSIGNED_FOR_TEST = process.env.FISCAL_UNSIGNED_FOR_TEST === '1' && /^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(process.env.DPS_FS_BASE ?? '')


/**
 * Команда фіскального сервера в черзі ключа (lane — РНОКПП); ДПС відповіла «обробка іншого запиту» (ключ зайнятий,
 * напр. касою на сервері) — ще до 6 спроб з паузою 0,5…3 с.
 */
export async function command(material, issuer, body, { raw = false, lane = 'default' } = {}) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await inLane(lane, () => commandOnce(material, issuer, body, { raw }))
    } catch (error) {
      if (!BUSY.test(error?.message ?? '') || attempt >= 6) throw error
      await sleep(500 * (attempt + 1))
    }
  }
}

/** Команда фіскального сервера, підписана ключем власника. raw — повернути байти (Z-звіт), інакше JSON. */
async function commandOnce(material, issuer, body, { raw = false } = {}) {
  const bytes = new TextEncoder().encode(JSON.stringify({ UID: randomUUID(), ...body }))
  const signed = UNSIGNED_FOR_TEST ? bytes : await signData(material, bytes, { issuer })
  let res
  try {
    res = await fetch(`${DPS_BASE}/cmd${raw ? '' : '?resultAsJson=true'}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: signed,
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
  } catch {
    throw new ApiError(502, 'Фіскальний сервер ДПС не відповідає. Спробуйте пізніше.', { code: 'DPS_UNREACHABLE' })
  }
  if (res.status === 204) return null
  const buf = new Uint8Array(await res.arrayBuffer())
  if (!res.ok) {
    const text = new TextDecoder().decode(buf).slice(0, 300)
    throw new ApiError(502, `ДПС: ${text || `помилка ${res.status}`}`, { code: 'DPS_ERROR' })
  }
  if (raw) return buf
  const text = new TextDecoder().decode(buf)
  try {
    const data = JSON.parse(text)
    if (data?.ErrorCode) throw new ApiError(502, `ДПС: ${data.ErrorMessage || data.ErrorCode}`, { code: 'DPS_ERROR' })
    return data
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError(502, 'Незрозуміла відповідь фіскального сервера ДПС', { code: 'DPS_ERROR' })
  }
}

const pick = (o, ...keys) => {
  for (const k of keys) if (o && o[k] != null) return o[k]
  return null
}
const money = (v) => {
  const n = Number(String(v ?? '0').replace(',', '.'))
  return Number.isFinite(n) ? n : 0
}
const blockOf = (xml, tag) => xml.match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`))?.[1] ?? ''
const valueOf = (xml, tag) => xml.match(new RegExp(`<${tag}>([^<]*)</${tag}>`))?.[1] ?? null

/** XML Z-звіту без пролога <?xml…?> (буває всередині підпису): від «<ZREP» до «</ZREP>». */
function zrepWithoutProlog(bytes) {
  const latin = new TextDecoder('latin1').decode(bytes)
  const start = latin.search(/<ZREP[\s>]/)
  const end = latin.indexOf('</ZREP>', start)
  if (start < 0 || end < 0) return null
  return new TextDecoder('windows-1251').decode(bytes.slice(start, end + 7))
}

/** Z-звіт (байти відповіді: CMS з XML усередині або XML) → { date 'YYYY-MM-DD', realiz, ret, testing }. */
export function parseZRep(bytes) {
  let xml = extractXml(bytes, 'ZREP') ?? zrepWithoutProlog(bytes)
  if (!xml) {
    // відповідь JSON із документом у base64 — про всяк випадок
    try {
      const json = JSON.parse(new TextDecoder().decode(bytes))
      const b64 = Object.values(json).find((v) => typeof v === 'string' && v.length > 100)
      if (b64) xml = extractXml(new Uint8Array(Buffer.from(b64, 'base64')), 'ZREP')
    } catch {
      // не JSON
    }
  }
  if (!xml) return null
  const head = blockOf(xml, 'ZREPHEAD')
  const d = String(valueOf(head, 'ORDERDATE') ?? '')
  const realiz = blockOf(xml, 'ZREPREALIZ')
  const ret = blockOf(xml, 'ZREPRETURN')
  const a = payForms(realiz)
  const b = payForms(ret)
  return {
    date: /^\d{8}$/.test(d) ? `${d.slice(4)}-${d.slice(2, 4)}-${d.slice(0, 2)}` : null,
    realiz: money(valueOf(realiz, 'SUM')),
    ret: money(valueOf(ret, 'SUM')),
    // чиста сума (продажі − повернення) за формами оплати
    cash: round2(a.cash - b.cash),
    card: round2(a.card - b.card),
    testing: /<TESTING>\s*(true|1)\s*<\/TESTING>/i.test(head),
  }
}

const round2 = (n) => Math.round(n * 100) / 100

/**
 * Форми оплати блоку Z-звіту (PAYFORMS/ROW: PAYFORMCD, PAYFORMNM, SUM) → { cash, card }.
 * Готівка — код 0 або назва «ГОТІВКА»; картка — код 1 або назва з «КАРТ», «БЕЗГОТІВ», «ТЕРМІНАЛ», «ЕКВАЙР»;
 * інші форми (переказ тощо) — ні в готівку, ні в картку (різниця з «разом» — «інше»).
 */
function payForms(part) {
  let cash = 0
  let card = 0
  for (const m of blockOf(part, 'PAYFORMS').matchAll(/<ROW[^>]*>([\s\S]*?)<\/ROW>/g)) {
    const code = String(valueOf(m[1], 'PAYFORMCD') ?? '').trim()
    const name = String(valueOf(m[1], 'PAYFORMNM') ?? '')
    const sum = money(valueOf(m[1], 'SUM'))
    if (code === '0' || /готів/i.test(name)) cash += sum
    else if (code === '1' || /карт|безгот|термінал|еквайр|card/i.test(name)) card += sum
  }
  return { cash, card }
}

/** Зміщення Києва на дату: «+02:00» взимку, «+03:00» влітку. */
function kyivOffset(y, m, d) {
  const name = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Kyiv', timeZoneName: 'shortOffset' })
    .formatToParts(new Date(Date.UTC(y, m - 1, d, 12)))
    .find((p) => p.type === 'timeZoneName')?.value ?? 'GMT+2'
  const h = Number(name.replace('GMT', '')) || 2
  return `+${String(h).padStart(2, '0')}:00`
}
const pad2 = (n) => String(n).padStart(2, '0')
/** Київський час дня: «YYYY-MM-DDTHH:MM:SS+03:00». */
const kyivAt = (y, m, d, time) => `${y}-${pad2(m)}-${pad2(d)}T${time}${kyivOffset(y, m, d)}`
/**
 * Межі запиту змін: ДПС дозволяє лише «в межах одного місяця» (за київським часом) — від 00:00:00 першого дня
 * до 23:59:59 останнього. m = 0 — 31 грудня попереднього року (зміна, що закривається Z-звітом уже в січні).
 */
export function monthRange(year, m) {
  if (m === 0) return { from: kyivAt(year - 1, 12, 31, '00:00:00'), to: kyivAt(year - 1, 12, 31, '23:59:59') }
  const last = new Date(Date.UTC(year, m, 0)).getUTCDate()
  return { from: kyivAt(year, m, 1, '00:00:00'), to: kyivAt(year, m, last, '23:59:59') }
}

// версія розбору: записи кешу старішої версії (могли зберегтися нулі через нерозібраний Z-звіт) читаються з ДПС заново
const CACHE_VER = 2

const logged = new Set()
const logOnce = (key, text) => {
  if (logged.has(key)) return
  logged.add(key)
  console.warn(text)
}
/** Початок відповіді для журналу: друковані знаки як є, решта — крапкою (без персональних даних — лише структура). */
const printable = (bytes) => new TextDecoder('latin1').decode((bytes ?? new Uint8Array()).subarray(0, 160)).replace(/[^\x20-\x7e]/g, '.')
/** День закриття зміни: ISO або «/Date(1539723599000)/». */
const dayOf = (v) => {
  const ms = String(v ?? '').match(/Date\((\d+)/)?.[1]
  const d = ms ? new Date(Number(ms)) : new Date(String(v ?? ''))
  return Number.isNaN(d.getTime()) ? null : d.toISOString().slice(0, 10)
}

/**
 * POST /api/tax/prro-income { networkId, year } →
 * { done, progress: { shifts, read }, registrars: [{ fiscal, name, object }],
 *   zreps: [{ registrar, date, realiz, ret, cash, card }], open: [{ registrar, realiz, ret, cash, card }], errors: [] }
 * Лише власник мережі, своїм ключем КЕП (ДПС віддає каси того, чий ключ).
 */
export async function prroIncome({ user }, body) {
  const network = await loadNetwork(body?.networkId)
  if (network.ownerId !== user.id) throw new ApiError(403, 'Дохід з ДПС бачить лише власник', { code: 'FORBIDDEN' })
  const kep = await loadKepForSigning(user.id)
  if (!kep) throw new ApiError(409, 'Завантажте свій ключ КЕП у «Налаштування → Ключ КЕП»', { code: 'NO_KEP' })
  return incomeOfKey(kep, Number(body?.year) || new Date().getFullYear())
}

/** Дохід платника, чий ключ kep (власника чи підключеного ФОП, server/fops.js), за рік — див. prroIncome. */
export async function incomeOfKey(kep, year) {
  const started = Date.now()
  const tin = String(kep.info?.taxId ?? '').trim()
  if (!/^\d{8,10}$/.test(tin)) throw new ApiError(409, 'У ключі КЕП немає РНОКПП', { code: 'NO_TIN' })
  const material = materialFromStored(kep.material)
  const issuer = kep.info?.issuer
  // усі команди цього платника — однією чергою (ДПС не приймає паралельних запитів одним ключем)
  const cmd = (b, opts = {}) => command(material, issuer, b, { ...opts, lane: tin })
  const now = new Date()
  const lastMonth = year < now.getFullYear() ? 12 : now.getMonth() + 1

  // каси платника
  const objects = pick(await cmd({ Command: 'Objects' }), 'TaxObjects') ?? []
  const registrars = objects.flatMap((o) =>
    (pick(o, 'TransactionsRegistrars') ?? []).map((r) => ({ fiscal: String(pick(r, 'NumFiscal')), name: pick(r, 'Name') ?? `Каса ${pick(r, 'NumLocal') ?? ''}`.trim(), object: pick(o, 'Name') ?? '' }))
  )

  const { rows: cachedRows } = await pool.query(`SELECT registrar, shift_id FROM dps_zreps WHERE tin = $1 AND ver = ${CACHE_VER}`, [tin])
  const cached = new Set(cachedRows.map((r) => `${r.registrar}:${r.shift_id}`))
  // списки змін минулих місяців (усі зміни закриті) не змінюються — беремо з dps_shift_months, у ДПС не питаємо
  const { rows: monthRows } = await pool.query('SELECT registrar, ym, shifts FROM dps_shift_months WHERE tin = $1', [tin])
  const monthCache = new Map(monthRows.map((r) => [`${r.registrar}:${r.ym}`, r.shifts]))
  const errors = []
  const open = []
  let shiftsTotal = 0
  let shiftsRead = 0
  let outOfTime = false
  // ДПС була зайнята й після повторів — дані неповні: done = false, пристрій спитає ще раз (дочитаємо)
  let incomplete = false
  const failed = (error) => {
    if (BUSY.test(error?.message ?? '') || error?.code === 'DPS_UNREACHABLE') incomplete = true
  }

  // 1) зміни за рік — по місяцях (і 31 грудня попереднього: така зміна закривається Z-звітом уже в цьому році),
  //    усі каси й місяці по черзі (LIMIT = 1), у межах BUDGET_MS — решту дочитає наступний запит
  const shiftsOf = new Map(registrars.map((r) => [r.fiscal, new Map()]))
  const monthJobs = registrars.flatMap((reg) => Array.from({ length: lastMonth + 1 }, (_, m) => ({ reg, m })))
  await inParallel(monthJobs, LIMIT, async ({ reg, m }) => {
    const ym = `${year}-${m}`
    let list = monthCache.get(`${reg.fiscal}:${ym}`)
    if (!list) {
      if (Date.now() - started > BUDGET_MS) {
        outOfTime = true
        return
      }
      const { from, to } = monthRange(year, m)
      try {
        list = pick(await cmd({ Command: 'Shifts', NumFiscal: Number(reg.fiscal), From: from, To: to }), 'Shifts') ?? []
      } catch (error) {
        // місяць до реєстрації каси тощо — не зупиняємось, беремо наступні; ДПС зайнята — дочитаємо наступним запитом
        failed(error)
        errors.push(`${reg.fiscal} ${from.slice(0, 7)}: ${error.message}`)
        return
      }
      // місяць минув (з запасом 3 дні) і всі зміни закриті — список остаточний, запам’ятовуємо
      const ended = new Date(to).getTime() + 3 * 86400000 < Date.now()
      if (ended && list.every((s) => pick(s, 'Closed'))) {
        await pool.query(
          'INSERT INTO dps_shift_months (tin, registrar, ym, shifts) VALUES ($1, $2, $3, $4) ON CONFLICT (tin, registrar, ym) DO UPDATE SET shifts = EXCLUDED.shifts',
          [tin, reg.fiscal, ym, JSON.stringify(list)]
        )
      }
    }
    for (const s of list) shiftsOf.get(reg.fiscal).set(String(pick(s, 'ShiftId')), s)
  })

  // 2) відкрита зміна каси — підсумки ще без Z-звіту (раз на касу)
  const openRegs = registrars.filter((reg) => [...shiftsOf.get(reg.fiscal).values()].some((s) => !pick(s, 'Closed')))
  await inParallel(openRegs, LIMIT, async (reg) => {
    try {
      const state = await cmd({ Command: 'TransactionsRegistrarState', NumFiscal: Number(reg.fiscal) })
      if (pick(state, 'Testing')) return
      const totals = pick(await cmd({ Command: 'LastShiftTotals', NumFiscal: Number(reg.fiscal) }), 'Totals')
      const forms = (part) => {
        let cash = 0
        let card = 0
        for (const f of pick(part, 'PayForm', 'PayForms') ?? []) {
          const code = String(pick(f, 'PayFormCode') ?? '')
          const name = String(pick(f, 'PayFormName') ?? '')
          if (code === '0' || /готів/i.test(name)) cash += money(pick(f, 'Sum'))
          else if (code === '1' || /карт|безгот|термінал|еквайр/i.test(name)) card += money(pick(f, 'Sum'))
        }
        return { cash, card }
      }
      const real = pick(totals, 'Real')
      const back = pick(totals, 'Ret')
      const a = forms(real)
      const b = forms(back)
      open.push({ registrar: reg.fiscal, realiz: money(pick(real, 'Sum')), ret: money(pick(back, 'Sum')), cash: round2(a.cash - b.cash), card: round2(a.card - b.card) })
    } catch (error) {
      failed(error)
      errors.push(`${reg.fiscal}: ${error.message}`)
    }
  })

  // 3) закриті зміни без Z-звіту в кеші — Documents → ZRep, по LIMIT одночасно, у межах BUDGET_MS
  const shiftJobs = []
  for (const reg of registrars) {
    for (const [shiftId, s] of shiftsOf.get(reg.fiscal)) {
      if (!pick(s, 'Closed')) continue
      shiftsTotal++
      if (cached.has(`${reg.fiscal}:${shiftId}`)) shiftsRead++
      else shiftJobs.push({ reg, shiftId, s })
    }
  }
  await inParallel(shiftJobs, LIMIT, async ({ reg, shiftId, s }) => {
    if (Date.now() - started > BUDGET_MS) {
      outOfTime = true
      return
    }
    try {
      const docs = pick(await cmd({ Command: 'Documents', NumFiscal: Number(reg.fiscal), ShiftId: Number(shiftId) }), 'Documents') ?? []
      const z = docs.find((d) => /^z/i.test(String(pick(d, 'DocClass') ?? '')) && !pick(d, 'Revoked'))
      if (!z) {
        // закрита зміна без Z-звіту в переліку — не кешуємо (могли не розпізнати), покажемо, що прийшло
        const kinds = [...new Set(docs.map((d) => `${pick(d, 'DocClass')}/${pick(d, 'CheckDocType') ?? ''}`))].join(', ')
        logOnce('nozrep', `[tax] prro-income: у зміні ${reg.fiscal}/${shiftId} немає Z-звіту; документи: ${kinds || 'немає'}`)
        throw new Error(`зміна без Z-звіту (${docs.length} док.)`)
      }
      const raw = await cmd({ Command: 'ZRep', RegistrarNumFiscal: Number(reg.fiscal), NumFiscal: String(pick(z, 'NumFiscal')) }, { raw: true })
      const parsed = parseZRep(raw)
      if (!parsed) {
        logOnce('badzrep', `[tax] prro-income: Z-звіт не розібрано; ${raw?.length ?? 0} байт, початок: ${printable(raw)}`)
        throw new Error('Z-звіт ДПС не розібрано')
      }
      await pool.query(
        `INSERT INTO dps_zreps (registrar, shift_id, tin, znum, zdate, realiz, ret, testing, cash, card, ver) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, ${CACHE_VER})
         ON CONFLICT (registrar, shift_id) DO UPDATE SET znum = EXCLUDED.znum, zdate = EXCLUDED.zdate, realiz = EXCLUDED.realiz, ret = EXCLUDED.ret, testing = EXCLUDED.testing, cash = EXCLUDED.cash, card = EXCLUDED.card, ver = EXCLUDED.ver, fetched_at = now()`,
        [reg.fiscal, Number(shiftId), tin, String(pick(z, 'NumFiscal')), parsed.date ?? dayOf(pick(s, 'Closed')), parsed.realiz, parsed.ret, parsed.testing, parsed.cash, parsed.card]
      )
      shiftsRead++
    } catch (error) {
      failed(error)
      errors.push(`${reg.fiscal}/${shiftId}: ${error.message}`)
    }
  })

  if (errors.length) console.warn('[tax] prro-income:', errors.length, 'помилок, напр.:', errors.slice(0, 3).join(' | '))
  const { rows } = await pool.query(
    `SELECT registrar, to_char(zdate, 'YYYY-MM-DD') AS date, realiz::float AS realiz, ret::float AS ret, coalesce(cash, 0)::float AS cash, coalesce(card, 0)::float AS card
     FROM dps_zreps WHERE tin = $1 AND ver = ${CACHE_VER} AND NOT testing AND zdate >= $2 AND zdate < $3 ORDER BY zdate`,
    [tin, `${year}-01-01`, `${year + 1}-01-01`]
  )
  return {
    done: !outOfTime && !incomplete,
    progress: { shifts: shiftsTotal, read: shiftsRead },
    registrars,
    zreps: rows,
    open,
    errors: errors.slice(0, 5),
  }
}
