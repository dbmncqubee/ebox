// Тестовий «фіскальний сервер ДПС» для перевірки ПРРО EBox без ДПС і без ключа КЕП
// (node scripts/fake-dps.mjs; порт — FAKE_DPS_PORT, за замовчуванням 8765). Розробка: dev-fiscal.mjs і dev-api-cash.mjs.
//
// Перевіряє як справжній сервер (наскільки описано в специфікації): XML за схемою, наскрізну
// локальну нумерацію (помилка 7), стан зміни (4, 5, 6, 8), офлайн пакети — номер у сесії,
// контрольне число, PREVDOCHASH (з 3-го документа = SHA-256 попереднього), відсутність TESTING у
// 102/103, REVOKELASTONLINEDOC; на пакет із 103 — нова офлайн сесія.
// Керування: GET /__control?mode=online|slow|down|lost|crash — «slow»: відповідь на документ за 0,8 с; «down»: 503 на все; «lost» (503) і «crash» (500): документ
// реєструється, але відповідь не доходить (503) — для перевірки відкликання. GET /__state — стан.

import { createHash } from 'node:crypto'
import { createServer } from 'node:http'

import { controlNumber, decodeCp1251, encodeCp1251 } from '../src/lib/fiscal/codec.js'
import { validateDpsXml } from './fiscal-schema.mjs'

const PORT = Number(process.env.FAKE_DPS_PORT) || 8765
let mode = 'online'
// Objects / Operators (server/fops.js); zreps — закриті зміни з Z-звітами [{ registrar, shiftId, date 'YYYY-MM-DD', realiz, ret }]
// (дохід, server/prro-income.js); cards — облікові картки кабінету за РНОКПП { [tin]: { group } } (/cabinet/payer_card)
let taxpayer = { objects: [], operators: [], zreps: [], cards: {}, byTin: {} }
const registrars = new Map() // fiscal → стан
let fiscalCounter = 1000
let sessionCounter = 500

const value = (xml, name) => xml.match(new RegExp(`<${name}>([^<]*)</${name}>`))?.[1] ?? null
const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex')
const seedOf = () => String(100000000000000 + Math.floor(Math.random() * 899999999999999))

function registrar(fiscal) {
  if (!registrars.has(fiscal)) {
    registrars.set(fiscal, {
      nextLocal: 1,
      shift: null, // { id, testing, openFiscal, z }
      docs: new Map(), // localNum → { fiscal, type, revoked }
      session: { id: String(++sessionCounter), seed: seedOf() },
      device: null,
      log: [],
    })
  }
  return registrars.get(fiscal)
}

class DpsFail extends Error {
  constructor(code, name, text) {
    super(`Код помилки: ${code} ${name}\r\n${text}`)
    this.code = code
    this.text = text
  }
}

const docClass = (xml) => (xml.includes('<ZREP') ? 'Z' : Number(value(xml, 'DOCTYPE')))

/** Перевірки одного документа (онлайн або офлайн) і зміна стану. */
function apply(r, xml, { offline }) {
  const errors = validateDpsXml(xml)
  if (errors.length) throw new DpsFail(9, 'DocumentValidationError', errors.join('; '))
  const localNum = Number(value(xml, 'ORDERNUM'))
  if (localNum !== r.nextLocal) throw new DpsFail(7, 'CheckLocalNumberInvalid', `Очікується локальний номер ${r.nextLocal}, отримано ${localNum}`)
  const kind = docClass(xml)
  const testing = value(xml, 'TESTING') === 'true'
  if ((value(xml, 'OFFLINE') === 'true') !== offline) throw new DpsFail(9, 'DocumentValidationError', offline ? 'Офлайн документ без OFFLINE' : 'OFFLINE в онлайн документі')
  if ((kind === 102 || kind === 103) && testing) throw new DpsFail(9, 'DocumentValidationError', 'TESTING заборонено в 102/103')
  if (kind === 100) {
    if (r.shift) throw new DpsFail(4, 'ShiftAlreadyOpened', 'Зміну вже відкрито')
    r.shift = { id: ++fiscalCounter, testing, z: false }
  } else if (kind === 0 || kind === 'Z' || kind === 101) {
    if (!r.shift) throw new DpsFail(5, 'ShiftNotOpened', 'Зміну не відкрито')
    if (r.shift.testing !== testing) throw new DpsFail(9, 'DocumentValidationError', 'У зміні — або всі тестові, або всі фіскальні')
    if (kind === 0 && r.shift.z) throw new DpsFail(9, 'DocumentValidationError', 'Після Z-звіту чеки заборонено')
    if (kind === 0 && value(xml, 'DOCSUBTYPE') === '5') {
      // сторно — лише останнього документа каси
      const last = r.docs.get(r.nextLocal - 1)
      if (!last || last.fiscal !== value(xml, 'ORDERSTORNUM')) throw new DpsFail(9, 'DocumentValidationError', 'Сторнувати можна лише останній чек')
      last.storned = true
    }
    if (kind === 'Z') {
      if (r.shift.z) throw new DpsFail(8, 'ZRepAlreadyRegistered', 'Z-звіт уже зареєстровано')
      r.shift.z = true
    }
    if (kind === 101) {
      if (!r.shift.z) throw new DpsFail(6, 'LastDocumentMustBeZRep', 'Спершу Z-звіт')
      r.shift = null
    }
  }
  const fiscal = offline ? value(xml, 'ORDERTAXNUM') : String(++fiscalCounter)
  r.docs.set(localNum, { fiscal, kind, sum: value(xml, 'SUM') })
  r.nextLocal = localNum + 1
  r.log.push({ localNum, kind, fiscal, offline, testing })
  return { localNum, fiscal, kind }
}

function ticket(xml, result, extra = '') {
  const t = `<?xml version="1.0" encoding="windows-1251"?><TICKET><UID>${value(xml, 'UID')}</UID><ORDERDATE>${value(xml, 'ORDERDATE')}</ORDERDATE><ORDERTIME>${value(xml, 'ORDERTIME')}</ORDERTIME><ORDERNUM>${result.localNum}</ORDERNUM><ORDERTAXNUM>${result.fiscal}</ORDERTAXNUM>${extra}<VER>1</VER></TICKET>`
  return encodeCp1251(t)
}

/** Пакет офлайн документів: номери в сесії, контрольні числа, ланцюжок гешів. */
function applyPackage(r, docs) {
  let answer = {}
  for (const bytes of docs) {
    const xml = decodeCp1251(bytes)
    const kind = docClass(xml)
    const [sessionId, n, control] = String(value(xml, 'ORDERTAXNUM') ?? '').split('.')
    const s = r.offline ?? (r.offline = { id: r.session.id, seed: r.session.seed, n: 0, prev: null })
    if (sessionId !== s.id) throw new DpsFail(10, 'PackageValidationError', `Сесія ${sessionId}, очікується ${s.id}`)
    if (Number(n) !== s.n + 1) throw new DpsFail(10, 'PackageValidationError', `Номер у сесії ${n}, очікується ${s.n + 1}`)
    if (Number(n) === 1 && kind !== 102) throw new DpsFail(10, 'PackageValidationError', 'Сесія починається з 102')
    const prevHash = value(xml, 'PREVDOCHASH')
    if (Number(n) >= 3 && prevHash !== s.prev) throw new DpsFail(10, 'PackageValidationError', `PREVDOCHASH документа ${n} не збігається з гешем попереднього`)
    if (Number(n) < 3 && prevHash) throw new DpsFail(10, 'PackageValidationError', `PREVDOCHASH у документі ${n} не очікується`)
    const sum = kind === 0 ? xml.match(/<CHECKTOTAL><SUM>([^<]*)/)?.[1] : null
    const expected = controlNumber({
      seed: s.seed,
      date: value(xml, 'ORDERDATE'),
      time: value(xml, 'ORDERTIME'),
      localNum: value(xml, 'ORDERNUM'),
      registrarFiscal: value(xml, 'CASHREGISTERNUM'),
      registrarLocal: value(xml, 'CASHDESKNUM'),
      sum,
      prevHash,
    })
    if (String(expected) !== control) throw new DpsFail(10, 'PackageValidationError', `Контрольне число документа ${n}: ${control}, очікується ${expected}`)
    if (kind === 102 && value(xml, 'REVOKELASTONLINEDOC') === 'true') {
      // відкликання останнього онлайн документа: його локальний номер займає 102
      const last = Math.max(...r.docs.keys())
      r.docs.get(last).revoked = true
      if (r.docs.get(last).kind === 0 && r.shift) r.log.push({ revoked: last })
      r.nextLocal = last
    }
    apply(r, xml, { offline: true })
    s.n = Number(n)
    s.prev = sha256(bytes)
    if (kind === 103) {
      r.session = { id: String(++sessionCounter), seed: seedOf() }
      r.offline = null
      answer = { OfflineSessionId: Number(r.session.id), OfflineSeed: Number(r.session.seed) }
    }
  }
  return answer
}

function send(res, status, body, type = 'application/json') {
  res.writeHead(status, { 'Content-Type': type })
  res.end(body)
}

createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost')
  if (url.pathname === '/__control') {
    mode = url.searchParams.get('mode') ?? mode
    return send(res, 200, JSON.stringify({ mode }))
  }
  if (url.pathname === '/__objects' && req.method === 'POST') {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    taxpayer = { zreps: [], cards: {}, ...JSON.parse(Buffer.concat(chunks).toString('utf8')) }
    return send(res, 200, '{}')
  }
  // кабінет ДПС: облікова картка (без підпису — Authorization = base64 РНОКПП)
  if (url.pathname.startsWith('/cabinet/payer_card')) {
    if (url.pathname !== '/cabinet/payer_card') return send(res, 200, '{}')
    const tin = Buffer.from(String(req.headers.authorization ?? ''), 'base64').toString('utf8')
    const card = taxpayer.cards?.[tin]
    if (!card) return send(res, 403, '{}')
    return send(res, 200, JSON.stringify([
      { idGroup: 1, values: { TIN: tin, FULL_NAME: card.name ?? 'Тест' } },
      ...(card.group ? [{ idGroup: 6, headers: { DATA_N: 'Дата', GRUP: 'Група', STAVKA: 'Ставка' }, values: { DATA_N: '01.01.2024', GRUP: String(card.group), STAVKA: '' } }] : []),
    ]))
  }
  if (url.pathname === '/__state') {
    return send(res, 200, JSON.stringify({ mode, registrars: Object.fromEntries([...registrars].map(([k, r]) => [k, { ...r, docs: Object.fromEntries(r.docs) }])) }, null, 2))
  }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const body = new Uint8Array(Buffer.concat(chunks))
  if (mode === 'down') return send(res, 503, 'Сервер недоступний', 'text/plain; charset=utf-8')
  if (mode === 'slow' && url.pathname === '/fs/doc') await new Promise((resolve) => setTimeout(resolve, 800))

  try {
    if (url.pathname === '/fs/doc') {
      const xml = decodeCp1251(body)
      const fiscal = value(xml, 'CASHREGISTERNUM')
      const r = registrar(fiscal)
      const result = apply(r, xml, { offline: false })
      if (mode === 'lost') return send(res, 503, 'Відповідь загублено', 'text/plain; charset=utf-8')
      // «crash»: документ зареєстровано, а сервер ДПС упав — 500 без «Код помилки» (аудит 2026-12-13)
      if (mode === 'crash') return send(res, 500, 'Internal Server Error', 'text/plain; charset=utf-8')
      const extra = docClass(xml) === 100 ? `<OFFLINESESSIONID>${r.session.id}</OFFLINESESSIONID><OFFLINESEED>${r.session.seed}</OFFLINESEED>` : ''
      return send(res, 200, ticket(xml, result, extra), 'application/octet-stream')
    }
    if (url.pathname === '/fs/cmd') {
      const cmd = JSON.parse(new TextDecoder().decode(body))
      const r = cmd.NumFiscal ? registrar(String(cmd.NumFiscal)) : null
      switch (cmd.Command) {
        // каси й касири платника (server/fops.js): тестові дані з /__objects (без підпису — хто платник, не знаємо)
        case 'Objects':
          // кілька організацій: byTin[код ключа] (сервер у тестовому режимі підказує код — TestSignerTin)
          return send(res, 200, JSON.stringify({ UID: cmd.UID, TaxObjects: taxpayer.byTin?.[cmd.TestSignerTin]?.objects ?? taxpayer.objects }))
        case 'Operators':
          return send(res, 200, JSON.stringify({ UID: cmd.UID, Operators: taxpayer.byTin?.[cmd.TestSignerTin]?.operators ?? taxpayer.operators }))
        // дохід (server/prro-income.js): зміни каси за період → документи зміни → Z-звіт
        case 'Shifts': {
          const from = String(cmd.From).slice(0, 10)
          const to = String(cmd.To).slice(0, 10)
          const list = taxpayer.zreps.filter((z) => String(z.registrar) === String(cmd.NumFiscal) && z.date >= from && z.date <= to)
          return send(res, 200, JSON.stringify({ UID: cmd.UID, Shifts: list.map((z) => ({ ShiftId: z.shiftId, Opened: `${z.date}T08:00:00`, Closed: `${z.date}T20:00:00` })) }))
        }
        case 'Documents':
          return send(res, 200, JSON.stringify({ UID: cmd.UID, Documents: [{ NumFiscal: `z${cmd.ShiftId}`, DocClass: 'ZRep' }] }))
        case 'ZRep': {
          const z = taxpayer.zreps.find((x) => String(x.registrar) === String(cmd.RegistrarNumFiscal) && `z${x.shiftId}` === String(cmd.NumFiscal))
          if (!z) throw new DpsFail(11, 'InvalidQueryParameter', 'Z-звіт не знайдено')
          const [y, m, d] = z.date.split('-')
          const xml = `<?xml version="1.0" encoding="windows-1251"?><ZREP><ZREPHEAD><ORDERDATE>${d}${m}${y}</ORDERDATE></ZREPHEAD><ZREPREALIZ><SUM>${z.realiz}</SUM></ZREPREALIZ><ZREPRETURN><SUM>${z.ret ?? 0}</SUM></ZREPRETURN></ZREP>`
          return send(res, 200, encodeCp1251(xml), 'application/octet-stream')
        }
        case 'ServerState':
          return send(res, 200, JSON.stringify({ UID: cmd.UID, Timestamp: new Date().toISOString() }))
        case 'TransactionsRegistrarState':
          // access[код ключа] — на яких ПРРО зареєстровано касира (5-ПРРО); інших — 401, як у ДПС
          if (taxpayer.access?.[cmd.TestSignerTin] && !taxpayer.access[cmd.TestSignerTin].includes(Number(cmd.NumFiscal)))
            return send(res, 401, 'Немає доступу до ПРРО', 'text/plain; charset=utf-8')
          return send(
            res,
            200,
            JSON.stringify({
              UID: cmd.UID,
              // IncludeTaxObject — ГО, до якої належить ПРРО (taxObjectOf: { ФН: TaxObjGuid })
              ...(cmd.IncludeTaxObject && taxpayer.taxObjectOf?.[cmd.NumFiscal] ? { TaxObject: { TaxObjGuid: taxpayer.taxObjectOf[cmd.NumFiscal] } } : {}),
              ShiftState: r.shift ? 1 : 0,
              OpenShiftFiscalNum: r.shift ? String(r.shift.id) : null,
              ZRepPresent: Boolean(r.shift?.z),
              Testing: Boolean(r.shift?.testing),
              Name: r.shift ? 'Тестовий Касир' : null,
              NextLocalNum: r.nextLocal,
              OfflineSupported: true,
              OfflineSessionId: Number(r.session.id),
              OfflineSeed: Number(r.session.seed),
              OfflineNextLocalNum: 1,
              OfflineSessionDuration: 0,
              OfflineSessionsMonthlyDuration: 125,
            })
          )
        case 'DeviceRegister':
          if (!r.device || cmd.Forced) r.device = cmd.DeviceId
          return send(res, 200, JSON.stringify({ UID: cmd.UID, DeviceId: r.device }))
        case 'DocumentInfoByLocalNum': {
          const doc = r.docs.get(Number(cmd.NumLocal))
          if (!doc) return send(res, 204, '')
          return send(res, 200, JSON.stringify({ UID: cmd.UID, NumFiscal: doc.fiscal, DocClass: doc.kind === 'Z' ? 'ZRep' : 'Check', Revoked: Boolean(doc.revoked), Storned: Boolean(doc.storned) }))
        }
        case 'SendOflPackage': {
          if (cmd.Documents.length > 100) throw new DpsFail(10, 'PackageValidationError', 'Більше 100 документів')
          const fiscal = value(decodeCp1251(Buffer.from(cmd.Documents[0], 'base64')), 'CASHREGISTERNUM')
          const answer = applyPackage(registrar(fiscal), cmd.Documents.map((d) => new Uint8Array(Buffer.from(d, 'base64'))))
          return send(res, 200, JSON.stringify({ UID: cmd.UID, ...answer }))
        }
        default:
          throw new DpsFail(11, 'InvalidQueryParameter', `Невідома команда ${cmd.Command}`)
      }
    }
    send(res, 404, 'Not found', 'text/plain')
  } catch (error) {
    if (!(error instanceof DpsFail)) {
      console.error(error)
      return send(res, 500, String(error), 'text/plain; charset=utf-8')
    }
    console.log('ВІДМОВА', error.message.replace(/\r\n/g, ' | '))
    if (url.pathname === '/fs/cmd' && url.searchParams.get('resultAsJson') === 'true') {
      return send(res, 200, JSON.stringify({ ErrorCode: error.code, ErrorMessage: error.text }))
    }
    send(res, 400, error.message, 'text/plain; charset=utf-8')
  }
}).listen(PORT, () => console.log(`fake DPS: http://localhost:${PORT}/fs (керування: /__control?mode=down|lost|online, стан: /__state)`))
