/**
 * Перевірка виписок банку на ЦЬОМУ комп’ютері (PGlite у пам’яті; банки й Railway не зачіпаються):
 * файл 1С і CSV → операції без повторів → «дохід чи ні» (еквайринг, свої, бюджет, повернення) → правило відправника →
 * дохід за період і «дірки» в покритті.
 * Запуск: node scripts/bank-selftest-local.mjs
 */
import { randomBytes } from 'node:crypto'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const PORT = 55443
const db = await PGlite.create()
const server = new PGLiteSocketServer({ db, port: PORT, host: '127.0.0.1', maxConnections: 30 })
await server.start()
process.env.DATABASE_URL = `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`
process.env.KEP_SECRET = randomBytes(32).toString('hex')

// імітація API ПриватБанка «Автоклієнт» (формат — з документації банку): 2 сторінки транзакцій, сторно не рахується
import http from 'node:http'
const PB_TOKEN = 'pb-test-token-123'
const PB_ACC = 'UA213052990000026001050012345'
const pbTx = [
  { REF: 'R1', REFN: '1', TRANTYPE: 'C', SUM: '7000.00', CCY: 'UAH', PR_PR: 'r', DATE_TIME_DAT_OD_TIM_P: '15.02.2026 10:00:00', AUT_CNTR_NAM: 'ТОВ Замовник', AUT_CNTR_ACC: 'UA553052990000026005000000001', AUT_CNTR_CRF: '33334444', OSND: 'Оплата за послуги згідно рах. 7' },
  { REF: 'R2', REFN: '1', TRANTYPE: 'C', SUM: '4100.00', CCY: 'UAH', PR_PR: 'r', DATE_TIME_DAT_OD_TIM_P: '16.02.2026 03:10:00', AUT_CNTR_NAM: 'АТ КБ ПРИВАТБАНК', AUT_CNTR_ACC: '29244825509100', AUT_CNTR_CRF: '14360570', OSND: 'Відшкодування по торговому еквайрингу за 15.02.2026' },
  { REF: 'R3', REFN: '1', TRANTYPE: 'C', SUM: '999.00', CCY: 'UAH', PR_PR: 't', DATE_TIME_DAT_OD_TIM_P: '17.02.2026 11:00:00', AUT_CNTR_NAM: 'Сторно', AUT_CNTR_ACC: '', AUT_CNTR_CRF: '', OSND: 'сторнована' },
  { REF: 'R4', REFN: '1', TRANTYPE: 'D', SUM: '1729.40', CCY: 'UAH', PR_PR: 'r', DATE_TIME_DAT_OD_TIM_P: '18.02.2026 12:00:00', AUT_CNTR_NAM: 'ГУК', AUT_CNTR_ACC: 'UA908999980314030698000020001', AUT_CNTR_CRF: '37993783', OSND: '*;101;1234567890;Єдиний податок' },
]
const pb = http
  .createServer((req, res) => {
    const u = new URL(req.url, 'http://x')
    const json = (code, body) => {
      res.writeHead(code, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (req.headers.token !== PB_TOKEN) return json(401, { status: 'ERROR', code: '401', message: 'Unauthorized' })
    if (!req.headers['user-agent']) return json(400, { status: 'ERROR', message: 'no User-Agent' })
    if (u.pathname === '/api/statements/balance') return json(200, { status: 'SUCCESS', type: 'balances', exist_next_page: false, balances: [{ acc: PB_ACC, currency: 'UAH', nameACC: 'ФОП Тест' }] })
    if (u.pathname === '/api/statements/transactions') {
      if (!/^\d{2}-\d{2}-\d{4}$/.test(u.searchParams.get('startDate') ?? '')) return json(400, { status: 'ERROR', message: 'bad date' })
      const inRange = u.searchParams.get('startDate')?.slice(3) === '02-2026' ? pbTx : []
      const page = u.searchParams.get('followId') ? 1 : 0
      return json(200, { status: 'SUCCESS', type: 'transactions', exist_next_page: page === 0 && inRange.length > 0, next_page_id: 'p2', transactions: inRange.slice(page * 2, page * 2 + 2) })
    }
    json(404, { status: 'ERROR', message: 'not found' })
  })
  .listen(55451)
process.env.PRIVAT_API_BASE = 'http://127.0.0.1:55451'
// імітація НБУ: курс USD на 05.11.2026 = 41,5; інший день — порожньо (НБУ не знає)
const nbu = http
  .createServer((req, res) => {
    const u = new URL(req.url, 'http://x')
    res.writeHead(200, { 'Content-Type': 'application/json' })
    res.end(JSON.stringify(u.searchParams.get('valcode') === 'USD' && u.searchParams.get('date') === '20261105' ? [{ cc: 'USD', rate: 41.5 }] : []))
  })
  .listen(55452)
process.env.NBU_API_BASE = 'http://127.0.0.1:55452'

const { migrate, pool } = await import('../server/db.js')
const auth = await import('../server/auth.js')
const bank = await import('../server/bank.js')
await migrate()

let failed = 0
const check = (name, ok, extra) => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}${!ok && extra !== undefined ? ` → ${JSON.stringify(extra)}` : ''}`)
}

const t = Date.now()
const user = (await auth.register({ lastName: 'Тест', firstName: 'Банк', email: `b${t}@t.test`, password: 'Test12345!' })).user
const who = { user }
const OWN = 'UA213223130000026007233566001'
const OWN2 = 'UA903052992990004149123456789'

// 1С: надходження від клієнта, еквайринг, свій переказ, ЄСВ (бюджет), повернення
const doc = (n, date, sum, payerAcc, payer, payerCode, recvAcc, recv, purpose, incoming = true) => `СекцияДокумент=Платежное поручение
Номер=${n}
Дата=${date}
Сумма=${sum}
ПлательщикСчет=${payerAcc}
Плательщик=${payer}
ПлательщикИНН=${payerCode}
ПолучательСчет=${recvAcc}
Получатель=${recv}
ПолучательИНН=1234567890
${incoming ? `ДатаПоступило=${date}` : `ДатаСписано=${date}`}
НазначениеПлатежа=${purpose}
КонецДокумента
`
const file1c = `1CClientBankExchange
ВерсияФормата=1.02
Кодировка=Windows
ДатаНачала=01.01.2026
ДатаКонца=31.03.2026
РасчСчет=${OWN}
${doc(1, '10.01.2026', '15000.00', 'UA113052990000026001234567890', 'ТОВ Клієнт', '12345678', OWN, 'ФОП Тест', 'Оплата за товар згідно рахунку 15')}${doc(2, '11.01.2026', '9800.50', 'UA563052990000029244000000001', 'АТ КБ ПРИВАТБАНК', '14360570', OWN, 'ФОП Тест', 'Відшкодування за операції з платіжними картками (еквайринг) 10.01.2026')}${doc(3, '12.01.2026', '5000.00', OWN2, 'Тест Банк', '1234567890', OWN, 'ФОП Тест', 'Переказ власних коштів')}${doc(4, '20.01.2026', '1902.34', OWN, 'ФОП Тест', '1234567890', 'UA898999980000355679201022001', 'ГУК у м.Києві', 'Єдиний внесок за I квартал', false)}${doc(5, '05.02.2026', '300.00', 'UA113052990000026001234567890', 'ТОВ Клієнт', '12345678', OWN, 'ФОП Тест', 'Повернення надміру сплачених коштів')}${doc(6, '06.02.2026', '2500.00', 'UA443220010000026201234567890', 'Іваненко І.І.', '2233445566', OWN, 'ФОП Тест', 'За консультацію')}${doc(6, '06.02.2026', '2500.00', 'UA443220010000026201234567890', 'Іваненко І.І.', '2233445566', OWN, 'ФОП Тест', 'За консультацію')}`
const b64 = (s, enc = 'windows-1251') => {
  if (enc === 'utf8') return Buffer.from(s, 'utf8').toString('base64')
  // windows-1251 через таблицю TextDecoder навпаки
  const dec = new TextDecoder('windows-1251')
  const map = new Map()
  for (let i = 0; i < 256; i++) map.set(dec.decode(Uint8Array.of(i)), i)
  return Buffer.from([...s].map((ch) => map.get(ch) ?? 63)).toString('base64')
}

const r1 = await bank.bankImport(who, { fileName: 'privat.txt', base64: b64(file1c) })
check('1С: прочитано 7 документів, записано 6 (повтор того самого № — один раз)', r1.total === 7 && r1.added === 6, r1)
check('1С: рахунок і період з файлу', r1.accounts[0] === OWN && r1.period.from === '2026-01-01' && r1.period.to === '2026-03-31', r1)
const again = await bank.bankImport(who, { fileName: 'privat.txt', base64: b64(file1c) })
check('той самий файл удруге — нічого нового', again.added === 0, again)

let inc = await bank.bankIncome(who, { from: '2026-01-01', to: '2026-04-01', tin: '1234567890' })
check('дохід: клієнт 15 000 + Іваненко 2 500 = 17 500', inc.income === 17500, inc.totals)
check('еквайринг окремо (вже в чеках ПРРО)', inc.totals.acquiring === 9800.5, inc.totals)
check('свій переказ — не дохід', inc.totals.own === 5000, inc.totals)
check('ЄСВ у бюджет — податки', inc.totals.budget === 1902.34, inc.totals)
check('повернення — не дохід', inc.totals.refund === 300, inc.totals)
check('I квартал виписка покрита — дірок немає', inc.gaps.length === 0, inc.gaps)

// правило: «від ТОВ Клієнт — не дохід» (напр. позика) → дохід 2 500
await bank.bankRule(who, { match: 'code:12345678', kind: 'loan' })
inc = await bank.bankIncome(who, { from: '2026-01-01', to: '2026-04-01', tin: '1234567890' })
check('правило відправника: ТОВ Клієнт → позика, дохід 2 500', inc.income === 2500 && inc.totals.loan === 15300, inc.totals)
await bank.bankRule(who, { match: 'code:12345678', kind: null })

// за рік — дірка (квітень–грудень без виписки)
inc = await bank.bankIncome(who, { from: '2026-01-01', to: '2027-01-01', tin: '1234567890' })
check('рік: дірка в покритті рахунку', inc.gaps.length === 1 && inc.gaps[0].iban === OWN && inc.gaps[0].to === '2026-03-31', inc.gaps)

// CSV іншого банку (без рахунку у файлі — вказати IBAN)
const csv = 'Дата операції;Контрагент;ЄДРПОУ контрагента;Призначення платежу;Кредит;Дебет\n02.04.2026;ТОВ Ромашка;87654321;Оплата послуг;12 000,00;\n03.04.2026;ТОВ Постачальник;11112222;Оплата товару;;4 000,00\n'
let err = await bank.bankImport(who, { fileName: 'oschad.csv', base64: b64(csv, 'utf8') }).catch((e) => e.code)
check('CSV без рахунку — просимо IBAN', err === 'BANK_NEED_ACCOUNT', err)
const r2 = await bank.bankImport(who, { fileName: 'oschad.csv', base64: b64(csv, 'utf8'), account: OWN2 })
check('CSV з IBAN: 2 операції', r2.added === 2 && r2.accounts[0] === OWN2, r2)
inc = await bank.bankIncome(who, { from: '2026-04-01', to: '2026-05-01', tin: '1234567890' })
check('CSV: дохід 12 000, витрата 4 000', inc.income === 12000 && inc.totals.expense === 4000, inc.totals)

const links = await bank.bankLinks(who)
check('підключення «файл» на кожен рахунок', links.links.length === 2 && links.links.every((l) => !l.api), links.links)

// ПриватБанк по API
err = await bank.bankConnect(who, { bank: 'privat', token: 'wrong-token-000' }).catch((e) => e.message)
check('ПриватБанк: неправильний токен — зрозуміла помилка', /не прийняв токен/.test(err), err)
const con = await bank.bankConnect(who, { bank: 'privat', token: PB_TOKEN })
check('ПриватБанк: рахунок з балансів', con.link.accounts[0].iban === PB_ACC && con.link.api, con.link)
await bank.queueSync(con.link.id)
const after = (await bank.bankLinks(who)).links.find((l) => l.id === con.link.id)
check('ПриватБанк: синхронізовано без помилки, покриття до сьогодні', !after.error && after.accounts[0].to === new Date().toISOString().slice(0, 10), after)
const { rows: stored } = await pool.query('SELECT secret FROM bank_links WHERE id = $1', [con.link.id])
check('токен у базі зашифрований (не відкритим текстом)', stored[0].secret && !stored[0].secret.includes(PB_TOKEN))
inc = await bank.bankIncome(who, { from: '2026-02-01', to: '2026-03-01', tin: '1234567890' })
// лютий: з 1С — повернення 300 і Іваненко 2 500; з Привату — Замовник 7 000, еквайринг 4 100, ЄП 1 729,40; сторно — ні
check('ПриватБанк: дохід лютого 2 500 + 7 000 = 9 500 (сторно не рахується)', inc.income === 9500, inc.totals)
check('ПриватБанк: еквайринг і ЄП розпізнано', inc.totals.acquiring === 4100 && inc.totals.budget === 1729.4, inc.totals)
await bank.queueSync(con.link.id)
const { rows: cnt } = await pool.query('SELECT count(*)::int AS n FROM bank_tx WHERE link_id = $1', [con.link.id])
check('повторна синхронізація не дублює операції', cnt[0].n === 3, cnt[0])
await bank.bankDelete(who, { id: con.link.id })
const { rows: gone } = await pool.query('SELECT count(*)::int AS n FROM bank_tx WHERE link_id = $1', [con.link.id])
check('відключення стирає токен і операції банку', gone[0].n === 0)
// внесення виторгу готівкою на свій рахунок — уже в Z-звітах, удруге не дохід
const own = { ibans: new Set(), codes: new Set() }
const kindOf = (purpose) => bank.classify({ amount: 3000, purpose, counter_iban: 'UA213223130000026007233566009' }, { rules: new Map(), own })
check('внесення готівки з каси — не дохід (уже в чеках)', ['Внесення готівки виторгу', 'Внесок готівкою ФОП', 'Інкасація виручки'].every((p) => kindOf(p) === 'cash'), ['Внесення готівки виторгу', 'Внесок готівкою ФОП', 'Інкасація виручки'].map(kindOf))
check('оплата від клієнта — дохід', kindOf('Оплата за товар згідно рах. 12') === 'income')
// повний дохід ФОП для «ФОП мережі»: incomeOf — та сама сума, що й маршрут
const viaFn = await bank.incomeOf(user.id, { from: '2026-01-01', to: '2027-01-01' })
const viaRoute = await bank.bankIncome(who, { from: '2026-01-01', to: '2027-01-01' })
check('incomeOf = /api/bank/income', viaFn.income === viaRoute.income && viaFn.connected, { viaFn: viaFn.income, viaRoute: viaRoute.income })
// валютний рахунок: 100 USD 05.11 за курсом НБУ 41,5 → 4 150 ₴ доходу; день без курсу — не рахується, але видно скільки
const fx = 'Дата;Контрагент;Призначення;Валюта;Кредит\n05.11.2026;Client Ltd;Payment for goods inv. 7;USD;100,00\n06.11.2026;Client Ltd;Payment for goods inv. 8;USD;50,00\n'
await bank.bankImport(who, { fileName: 'usd.csv', base64: b64(fx, 'utf8'), account: 'UA903052990000026001234567890' })
inc = await bank.bankIncome(who, { from: '2026-11-01', to: '2026-12-01' })
check('валюта: 100 USD × 41,5 (НБУ) = 4 150 ₴ доходу', inc.income === 4150 && inc.items.some((i) => i.currency === 'USD' && i.rate === 41.5 && i.amount === 4150), { income: inc.income, items: inc.items })
check('валюта: без курсу НБУ — не рахується, позначено', inc.noRate === 1, inc.noRate)
pb.close()
nbu.close()

await pool.end()
await server.stop()
await db.close()
console.log(failed ? `\n${failed} перевірок НЕ пройдено` : '\nУсі перевірки виписок пройдено')
process.exit(failed ? 1 : 0)
