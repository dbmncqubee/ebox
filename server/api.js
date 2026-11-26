/**
 * /api/* — акаунти й синхронізація (SYNC.md). JSON; помилка → { error, code, field } зі статусом.
 * Програма для Windows звертається з app://ebox — дозволяємо інші джерела (CORS): вхід лише токеном
 * у заголовку Authorization (не cookie), тож чужий сайт без токена нічого не зробить.
 */
import * as auth from './auth.js'
import { clientIp } from './login-guard.js'
import { listClientErrors, reportClientError, reportCsp } from './client-errors.js'
import * as staff from './staff.js'
import { ApiError } from './auth.js'
import { hasDb, migrate } from './db.js'
import * as sync from './sync.js'
import { proxyTsp } from './tsp.js'
import { kepDelete, kepEncCert, kepGet, kepInfo, kepSave } from './kep.js'
import * as cash from './cash.js'
import { filedDeclarations, filingCheck, payerCard, submitReport } from './tax.js'
import { prroIncome } from './prro-income.js'
import { listJournal, unreadJournal } from './journal.js'
import { publicReceiptById } from './ereceipt.js'
import * as terminals from './terminals.js'
import * as workplace from './workplace.js'
import { fetchPhoto, readRaw, savePhoto, sendPhoto, startPhotoSweep } from './photos.js'
import * as shop from './shop.js'
import * as siteApi from './shop-api.js'
import * as novaposhta from './novaposhta.js'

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
    .then(() => {
      console.log('API: база готова')
      startPhotoSweep()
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
  // публічне API інтернет-магазину — за ключем мережі, свій CORS (server/shop.js)
  if (url.pathname.startsWith('/api/v1/')) {
    if (!ready) return send(res, 503, { error: 'Сервер даних ще не підключено' }), true
    await ready
    return shop.handlePublicShop(req, res, url)
  }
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
    // API для сайту — за ключем мережі, без входу (server/shop-api.js)
    if (url.pathname === '/api/v1' || url.pathname.startsWith('/api/v1/')) return await siteApi.handleSiteApi(req, res, url), true
    // фото товару за id (sha256) — без входу, щоб <img> працював (server/photos.js)
    if (req.method === 'GET' && url.pathname.startsWith('/api/photos/')) return await sendPhoto(res, url.pathname.slice('/api/photos/'.length), CORS), true
    // працівник за одноразовим посиланням (без входу): хто запрошує → задати пароль і увійти
    if (route === 'GET /api/staff/invite') return send(res, 200, await staff.inviteInfo(url.searchParams.get('token'))), true
    if (route === 'POST /api/staff/accept') return send(res, 200, await staff.acceptInvite(await readBody(req, SMALL_BODY))), true

    // звіти про помилки з пристроїв — і до входу (вхід, якщо є, додаємо до звіту)
    if (route === 'POST /api/client-errors') {
      const body = await readBody(req, SMALL_BODY)
      const maybe = req.headers.authorization ? await auth.authenticate(req).catch(() => null) : null
      return send(res, 200, await reportClientError(req, body, maybe)), true
    }
    if (route === 'POST /api/client-errors/csp') return send(res, 200, await reportCsp(req, await readBody(req, SMALL_BODY))), true

    const who = await auth.authenticate(req)
    who.ip = clientIp(req) // робоче місце: чи пристрій у мережі магазину (server/workplace.js)
    // працівник поза робочим часом / призупинений — ЛИШЕ ПЕРЕГЛЯД: читати (GET) можна, вийти можна, решта — помилка;
    // кожна відповідь каже про це заголовком (програма вимикає все, що змінює дані)
    if (who.readOnly) {
      res.setHeader('X-EBox-Readonly', encodeURIComponent(who.readOnly.message))
      // лише перегляд, але вийти й попросити власника дозволу — можна
      if (req.method !== 'GET' && route !== 'POST /api/auth/logout' && route !== 'POST /api/staff/request' && !TERMINAL_HOST.has(route)) throw who.readOnly
    }
    // одноразовий квиток для «живого» каналу (токен — лише в заголовку)
    if (route === 'POST /api/sync/events-ticket') return send(res, 200, auth.issueEventsTicket(req)), true
    if (route === 'GET /api/sync/events') {
      await sync.events(req, res, who)
      return true
    }
    if (route === 'GET /api/client-errors') return send(res, 200, await listClientErrors(who)), true
    if (route === 'GET /api/me') return send(res, 200, { user: await staff.accountOf(who.user), sessionId: who.sessionId }), true
    // працівники власника («Команда»)
    if (route === 'GET /api/staff') return send(res, 200, await staff.listStaff(who)), true
    if (route === 'POST /api/staff/create') return send(res, 200, await staff.createStaff(who, await readBody(req))), true
    if (route === 'POST /api/staff/link') return send(res, 200, await staff.renewLink(who, await readBody(req))), true
    if (route === 'POST /api/staff/status') return send(res, 200, await staff.setStaffStatus(who, await readBody(req))), true
    // запит працівника «дозвольте працювати» → сповіщення власнику → «Дозволити» / «Відхилити»
    if (route === 'POST /api/staff/request') return send(res, 200, await staff.sendAccessRequest(who)), true
    if (route === 'GET /api/staff/request') return send(res, 200, await staff.myAccessRequest(who)), true
    if (route === 'GET /api/staff/requests') return send(res, 200, await staff.listAccessRequests(who)), true
    if (route === 'POST /api/staff/request/answer') return send(res, 200, await staff.answerAccessRequest(who, await readBody(req))), true
    if (route === 'POST /api/auth/logout') return send(res, 200, (await auth.logout(who), { ok: true })), true
    if (route === 'POST /api/auth/profile') return send(res, 200, await auth.updateProfile(who, await readBody(req))), true
    if (route === 'POST /api/auth/password') return send(res, 200, await auth.changePassword(who, await readBody(req))), true
    if (route === 'GET /api/auth/sessions') return send(res, 200, await auth.listSessions(who)), true
    if (route === 'POST /api/auth/sessions/revoke') return send(res, 200, await auth.revokeSession(who, await readBody(req))), true
    // фото товарів окремими файлами (server/photos.js)
    if (route === 'POST /api/photos') return send(res, 200, await savePhoto(who, await readRaw(req))), true
    if (route === 'POST /api/photos/fetch') {
      const { mime, buf } = await fetchPhoto(await readBody(req))
      res.writeHead(200, { 'Content-Type': mime, 'Content-Length': buf.length, 'Cache-Control': 'no-store', ...CORS })
      res.end(buf)
      return true
    }
    // ключі «Сайт і API» (server/shop-api.js)
    if (route === 'GET /api/site-keys') return send(res, 200, await siteApi.listKeys(who, url)), true
    if (route === 'POST /api/site-keys') return send(res, 200, await siteApi.createKey(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/site-keys/revoke') return send(res, 200, await siteApi.revokeKey(who, await readBody(req, SMALL_BODY))), true
    // ключ API Нової пошти мережі (server/novaposhta.js)
    if (route === 'GET /api/novaposhta/key') return send(res, 200, await novaposhta.keyInfo(who, url)), true
    if (route === 'POST /api/novaposhta/key') return send(res, 200, await novaposhta.saveKey(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/novaposhta/key/delete') return send(res, 200, await novaposhta.deleteKey(who, await readBody(req, SMALL_BODY))), true
    if (route === 'GET /api/novaposhta/lookup/cities') return send(res, 200, await novaposhta.lookupCities(who, url)), true
    if (route === 'GET /api/novaposhta/lookup/warehouses') return send(res, 200, await novaposhta.lookupWarehouses(who, url)), true
    if (route === 'POST /api/novaposhta/ttn') return send(res, 200, await novaposhta.createTtnManually(who, await readBody(req, SMALL_BODY))), true
    // журнал дій мережі (server/journal.js)
    if (route === 'GET /api/journal') return send(res, 200, await listJournal(who, url)), true
    if (route === 'GET /api/journal/unread') return send(res, 200, await unreadJournal(who, url)), true
    // ключі API інтернет-магазину (server/shop.js)
    if (route === 'GET /api/shop/keys') return send(res, 200, await shop.listKeys(who, url)), true
    if (route === 'POST /api/shop/keys') return send(res, 200, await shop.createKey(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/shop/keys/revoke') return send(res, 200, await shop.revokeKey(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/shop/keys/rights') return send(res, 200, await shop.setKeyRights(who, await readBody(req, SMALL_BODY))), true
    // оплата з телефона на термінал каси (server/terminals.js)
    if (route === 'POST /api/terminal/find') return send(res, 200, await terminals.find(req, who, await readBody(req, SMALL_BODY))), true
    if (route === 'GET /api/terminal/find') return send(res, 200, await terminals.findResult(who, url)), true
    if (route === 'POST /api/terminal/pay') return send(res, 200, await terminals.pay(who, await readBody(req, SMALL_BODY))), true
    if (route === 'GET /api/terminal/job') return send(res, 200, await terminals.job(who, url)), true
    if (route === 'POST /api/terminal/cancel') return send(res, 200, await terminals.cancel(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/terminal/found') return send(res, 200, await terminals.found(req, who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/terminal/take') return send(res, 200, await terminals.take(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/terminal/stage') return send(res, 200, await terminals.stage(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/terminal/result') return send(res, 200, await terminals.result(who, await readBody(req, SMALL_BODY))), true
    // «Моє робоче місце» (server/workplace.js)
    if (route === 'GET /api/workplace') return send(res, 200, await workplace.state(who, url)), true
    if (route === 'POST /api/workplace/start') return send(res, 200, await workplace.start(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/workplace/request') return send(res, 200, await workplace.request(who, await readBody(req, SMALL_BODY))), true
    if (route === 'GET /api/workplace/notices') return send(res, 200, await workplace.notices(who)), true
    if (route === 'POST /api/workplace/answer') return send(res, 200, await workplace.answer(who, await readBody(req, SMALL_BODY))), true
    if (route === 'GET /api/workplace/now') return send(res, 200, await workplace.now(who, url)), true
    if (route === 'GET /api/sync') return send(res, 200, await sync.pull(who, url)), true
    if (route === 'POST /api/sync/push') return send(res, 200, await sync.push(who, await readBody(req))), true
    // ключ КЕП акаунта (зашифрований на сервері; файл і пароль — лише власнику)
    if (route === 'GET /api/kep/info') return send(res, 200, await kepInfo(who)), true
    if (route === 'GET /api/kep') return send(res, 200, await kepGet(who)), true
    // каса на сервері (server/cash.js): зміни й чеки — сервер як єдиний «пристрій» ПРРО
    if (route === 'GET /api/cash/status') return send(res, 200, await cash.status(who, url)), true
    if (route === 'POST /api/cash/open') return send(res, 200, await cash.openShift(who, await readBody(req))), true
    if (route === 'POST /api/cash/find-sale') return send(res, 200, await cash.findSales(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/cash/check') return send(res, 200, await cash.checkReceiptDraft(who, await readBody(req))), true
    if (route === 'POST /api/cash/receipt') return send(res, 200, await cash.addReceipt(who, await readBody(req))), true
    if (route === 'POST /api/cash/service') return send(res, 200, await cash.serviceCash(who, await readBody(req))), true
    if (route === 'POST /api/cash/close') return send(res, 200, await cash.closeShift(who, await readBody(req))), true
    if (route === 'POST /api/kep') return send(res, 200, await kepSave(who, await readBody(req))), true
    if (route === 'POST /api/kep/delete') return send(res, 200, await kepDelete(who)), true
    if (route === 'POST /api/kep/enc-cert') return send(res, 200, await kepEncCert(who, await readBody(req))), true
    // дані платника з Електронного кабінету ДПС для декларації (лише читання, ключем КЕП власника)
    if (route === 'POST /api/tax/payer-card') return send(res, 200, await payerCard(who, await readBody(req))), true
    if (route === 'POST /api/tax/filing-check') return send(res, 200, await filingCheck(who)), true
    if (route === 'POST /api/tax/prro-income') return send(res, 200, await prroIncome(who, await readBody(req))), true
    if (route === 'POST /api/tax/filed') return send(res, 200, await filedDeclarations(who, await readBody(req))), true
    if (route === 'POST /api/tax/submit') return send(res, 200, await submitReport(who, await readBody(req))), true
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
