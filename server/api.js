/**
 * /api/* — акаунти й синхронізація (SYNC.md). JSON; помилка → { error, code, field } зі статусом.
 * Програма для Windows звертається з app://ebox — дозволяємо інші джерела (CORS): вхід лише токеном
 * у заголовку Authorization (не cookie), тож чужий сайт без токена нічого не зробить.
 */
import * as auth from './auth.js'
import { clientIp } from './login-guard.js'
import { listClientErrors, reportClientError, reportCsp } from './client-errors.js'
import * as members from './members.js'
import { ApiError } from './auth.js'
import { hasDb, migrate } from './db.js'
import * as sync from './sync.js'
import { proxyTsp } from './tsp.js'
import { fopKeyChanged, fops, forgetFopsOf } from './fops.js'
import { kepDelete, kepGet, kepInfo, kepSave } from './kep.js'
import { bankConnect, bankDelete, bankImport, bankIncome, bankLinks, bankRule, bankSync, startBankSync } from './bank.js'
import * as cash from './cash.js'
import { listJournal, unreadJournal } from './journal.js'
import { publicReceiptById } from './ereceipt.js'
import * as terminals from './terminals.js'
import * as workplace from './workplace.js'
import { fetchPhoto, readRaw, savePhoto, sendPhoto, startPhotoSweep } from './photos.js'

const MAX_BODY = 30 * 1024 * 1024 // старі фото товарів у записах (data-URL), поки пристрої не перевели їх у файли
// комп’ютер каси — лише посередник між телефоном і терміналом: працює й тоді, коли на ньому профіль «лише перегляд»
const TERMINAL_HOST = new Set(['POST /api/terminal/found', 'POST /api/terminal/take', 'POST /api/terminal/stage', 'POST /api/terminal/result'])
const SMALL_BODY = 256 * 1024 // запити без входу: реєстрація, вхід, запрошення, звіти про помилки

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  'Access-Control-Max-Age': '86400',
  // «лише перегляд» працівника (lib/api читає його в кожній відповіді)
  'Access-Control-Expose-Headers': 'X-EBox-Readonly',
}

let ready = null
export function startApi() {
  if (!hasDb) {
    console.log('API: немає DATABASE_URL — лише сайт')
    return
  }
  ready = migrate()
    .then(() => members.migrateLegacyStaff())
    .then(() => {
      console.log('API: база готова')
      startPhotoSweep()
      startBankSync()
    })
    .catch((err) => {
      console.error('API: не вдалося підготувати базу', err)
      throw err
    })
}

/** Тіло запиту JSON; limit — найбільший розмір (без входу — малий, щоб чужі не вантажили сервер мегабайтами). */
function readBody(req, limit = MAX_BODY) {
  return new Promise((resolve, reject) => {
    let size = 0
    const chunks = []
    req.on('data', (chunk) => {
      size += chunk.length
      if (size > limit) {
        reject(new ApiError(413, 'Забагато даних за раз'))
        req.destroy()
        return
      }
      chunks.push(chunk)
    })
    req.on('end', () => {
      if (!chunks.length) return resolve({})
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')))
      } catch {
        reject(new ApiError(400, 'Неправильні дані'))
      }
    })
    req.on('error', reject)
  })
}

function send(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS })
  res.end(JSON.stringify(body))
}

/** Обробити /api/*; true — оброблено. */
export async function handleApi(req, res, url) {
  if (!url.pathname.startsWith('/api/')) return false
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS)
    res.end()
    return true
  }
  // позначка часу на КЕП для документів ПРРО (без бази й входу; лише сервери TSP центрів КЕП)
  if (req.method === 'POST' && url.pathname === '/api/tsp') {
    await proxyTsp(req, res, url, CORS)
    return true
  }
  try {
    if (!ready) throw new ApiError(503, 'Сервер даних ще не підключено')
    await ready
    const route = `${req.method} ${url.pathname}`
    // без входу
    if (route === 'POST /api/auth/register') return send(res, 200, await auth.register(await readBody(req, SMALL_BODY), clientIp(req))), true
    if (route === 'POST /api/auth/login') return send(res, 200, await auth.login(await readBody(req, SMALL_BODY), clientIp(req))), true
    if (route === 'GET /api/health') return send(res, 200, { ok: true }), true
    // електронний чек для покупця — без входу, за секретним publicId (server/ereceipt.js)
    if (req.method === 'GET' && url.pathname.startsWith('/api/public/receipt/')) return send(res, 200, await publicReceiptById(decodeURIComponent(url.pathname.slice('/api/public/receipt/'.length)))), true
    // фото товару за id (sha256) — без входу, щоб <img> працював (server/photos.js)
    if (req.method === 'GET' && url.pathname.startsWith('/api/photos/')) return await sendPhoto(res, url.pathname.slice('/api/photos/'.length), CORS), true
    // одноразове посилання в мережу (без входу): куди кличуть (server/members.js)
    if (route === 'GET /api/members/invite') return send(res, 200, await members.inviteInfo(url.searchParams.get('token'))), true

    // звіти про помилки з пристроїв — і до входу (вхід, якщо є, додаємо до звіту)
    if (route === 'POST /api/client-errors') {
      const body = await readBody(req, SMALL_BODY)
      const maybe = req.headers.authorization ? await auth.authenticate(req).catch(() => null) : null
      return send(res, 200, await reportClientError(req, body, maybe)), true
    }
    if (route === 'POST /api/client-errors/csp') return send(res, 200, await reportCsp(req, await readBody(req, SMALL_BODY))), true

    const who = await auth.authenticate(req)
    who.ip = clientIp(req) // робоче місце: чи пристрій у мережі магазину (server/workplace.js)
    // у чужій мережі поза робочим часом / призупинено — там ЛИШЕ ПЕРЕГЛЯД (server/members.js): кожна відповідь каже,
    // де саме (заголовок { мережа → текст }), а зміни в такій мережі — помилка (body нижче, sync.push — по діях)
    who.restricted = await members.restrictionsOf(who.user)
    if (Object.keys(who.restricted).length) {
      res.setHeader('X-EBox-Readonly', encodeURIComponent(JSON.stringify(Object.fromEntries(Object.entries(who.restricted).map(([id, r]) => [id, r.message])))))
    }
    // тіло запиту зі змінами: мережа «лише перегляд» — відмова (комп’ютер каси для терміналу — посередник, працює)
    const body = async (limit) => {
      const data = await readBody(req, limit)
      const limited = !TERMINAL_HOST.has(route) && who.restricted[data?.networkId]
      if (limited) throw new ApiError(403, limited.message, { code: limited.code })
      return data
    }
    // одноразовий квиток для «живого» каналу (токен — лише в заголовку)
    if (route === 'POST /api/sync/events-ticket') return send(res, 200, auth.issueEventsTicket(req)), true
    if (route === 'GET /api/sync/events') {
      await sync.events(req, res, who)
      return true
    }
    if (route === 'GET /api/client-errors') return send(res, 200, await listClientErrors(who)), true
    if (route === 'GET /api/me') return send(res, 200, { user: auth.toAccount(who.user), sessionId: who.sessionId }), true
    // люди мережі (server/members.js): посилання, призупинити / звільнити, вийти, запит «дозвольте працювати»
    if (route === 'POST /api/members/invite') return send(res, 200, await members.createInvite(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/members/invites') return send(res, 200, await members.listInvites(who, url)), true
    if (route === 'POST /api/members/invite/cancel') return send(res, 200, await members.cancelInvite(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/members/join') return send(res, 200, await members.acceptInvite(who, await readBody(req, SMALL_BODY))), true
    // «Код для роботи»: людина бере код у профілі → той, хто керує людьми, вписує його в «Запросити» (server/members.js)
    if (route === 'POST /api/members/code') return send(res, 200, await members.createJoinCode(who)), true
    if (route === 'GET /api/members/code') return send(res, 200, await members.myJoinCode(who, url)), true
    if (route === 'POST /api/members/code/check') return send(res, 200, await members.checkJoinCode(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/members/add') return send(res, 200, await members.addByCode(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/members/status') return send(res, 200, await members.setMemberStatus(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/members/leave') return send(res, 200, await members.leaveNetwork(who, await readBody(req, SMALL_BODY))), true
    // «лише перегляд», але попросити дозволу можна
    if (route === 'POST /api/members/request') return send(res, 200, await members.sendAccessRequest(who, await readBody(req, SMALL_BODY))), true
    if (route === 'GET /api/members/request') return send(res, 200, await members.myAccessRequest(who, url)), true
    if (route === 'GET /api/members/requests') return send(res, 200, await members.listAccessRequests(who)), true
    if (route === 'POST /api/members/request/answer') return send(res, 200, await members.answerAccessRequest(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/auth/logout') return send(res, 200, (await auth.logout(who), { ok: true })), true
    if (route === 'POST /api/auth/profile') return send(res, 200, await auth.updateProfile(who, await body())), true
    if (route === 'POST /api/auth/password') return send(res, 200, await auth.changePassword(who, await body())), true
    if (route === 'GET /api/auth/sessions') return send(res, 200, await auth.listSessions(who)), true
    if (route === 'POST /api/auth/sessions/revoke') return send(res, 200, await auth.revokeSession(who, await body())), true
    // фото товарів окремими файлами (server/photos.js)
    if (route === 'POST /api/photos') return send(res, 200, await savePhoto(who, await readRaw(req))), true
    if (route === 'POST /api/photos/fetch') {
      const { mime, buf } = await fetchPhoto(await body())
      res.writeHead(200, { 'Content-Type': mime, 'Content-Length': buf.length, 'Cache-Control': 'no-store', ...CORS })
      res.end(buf)
      return true
    }
    // журнал дій мережі (server/journal.js)
    if (route === 'GET /api/journal') return send(res, 200, await listJournal(who, url)), true
    if (route === 'GET /api/journal/unread') return send(res, 200, await unreadJournal(who, url)), true
    // оплата з телефона на термінал каси (server/terminals.js)
    if (route === 'POST /api/terminal/find') return send(res, 200, await terminals.find(req, who, await body(SMALL_BODY))), true
    if (route === 'GET /api/terminal/find') return send(res, 200, await terminals.findResult(who, url)), true
    if (route === 'POST /api/terminal/pay') return send(res, 200, await terminals.pay(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/terminal/job') return send(res, 200, await terminals.job(who, url)), true
    if (route === 'POST /api/terminal/cancel') return send(res, 200, await terminals.cancel(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/found') return send(res, 200, await terminals.found(req, who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/take') return send(res, 200, await terminals.take(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/stage') return send(res, 200, await terminals.stage(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/result') return send(res, 200, await terminals.result(who, await body(SMALL_BODY))), true
    // «Моє робоче місце» (server/workplace.js)
    if (route === 'GET /api/workplace') return send(res, 200, await workplace.state(who, url)), true
    if (route === 'POST /api/workplace/start') return send(res, 200, await workplace.start(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/workplace/request') return send(res, 200, await workplace.request(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/workplace/notices') return send(res, 200, await workplace.notices(who)), true
    if (route === 'POST /api/workplace/answer') return send(res, 200, await workplace.answer(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/workplace/now') return send(res, 200, await workplace.now(who, url)), true
    if (route === 'GET /api/sync') return send(res, 200, await sync.pull(who, url)), true
    if (route === 'POST /api/sync/push') return send(res, 200, await sync.push(who, await body())), true
    // ключ КЕП акаунта (зашифрований на сервері; файл і пароль — лише власнику)
    if (route === 'GET /api/kep/info') return send(res, 200, await kepInfo(who)), true
    if (route === 'GET /api/kep') return send(res, 200, await kepGet(who)), true
    // каса на сервері (server/cash.js): зміни й чеки — сервер як єдиний «пристрій» ПРРО
    if (route === 'GET /api/cash/status') return send(res, 200, await cash.status(who, url)), true
    if (route === 'POST /api/cash/open') return send(res, 200, await cash.openShift(who, await body())), true
    if (route === 'POST /api/cash/find-sale') return send(res, 200, await cash.findSales(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/cash/check') return send(res, 200, await cash.checkReceiptDraft(who, await body())), true
    if (route === 'POST /api/cash/receipt') return send(res, 200, await cash.addReceipt(who, await body())), true
    if (route === 'POST /api/cash/service') return send(res, 200, await cash.serviceCash(who, await body())), true
    if (route === 'POST /api/cash/close') return send(res, 200, await cash.closeShift(who, await body())), true
    if (route === 'POST /api/kep') {
      const result = await kepSave(who, await body())
      // ключ іншої людини (інший РНОКПП) — її ФОП у мережах відключається (server/fops.js)
      await fopKeyChanged(who.user.id, result.info?.taxId)
      return send(res, 200, result), true
    }
    if (route === 'POST /api/kep/delete') {
      const result = await kepDelete(who)
      // ФОП мережі без ключа: його каси зникають (server/fops.js)
      await forgetFopsOf(who.user.id)
      return send(res, 200, result), true
    }
    // ФОП мережі (server/fops.js): підключити, згода, оновити з ДПС, відключити
    if (route === 'POST /api/fops') return send(res, 200, await fops(who, await body(SMALL_BODY))), true
    // виписки банків (server/bank.js): підключення API, файл, дохід за період — лише свої, своїм входом
    if (route === 'GET /api/bank') return send(res, 200, await bankLinks(who)), true
    if (route === 'POST /api/bank/connect') return send(res, 200, await bankConnect(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/bank/delete') return send(res, 200, await bankDelete(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/bank/sync') return send(res, 200, await bankSync(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/bank/import') return send(res, 200, await bankImport(who, await body())), true
    if (route === 'POST /api/bank/income') return send(res, 200, await bankIncome(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/bank/rule') return send(res, 200, await bankRule(who, await body(SMALL_BODY))), true
    throw new ApiError(404, 'Немає такої дії')
  } catch (err) {
    if (err instanceof ApiError) {
      send(res, err.status, { error: err.message, code: err.code, field: err.field })
    } else {
      console.error('API', req.method, url.pathname, err)
      send(res, 500, { error: 'Помилка сервера. Спробуйте ще раз.', code: 'SERVER' })
    }
  }
  return true
}
