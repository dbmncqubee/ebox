/**
 * /api/* — акаунти й синхронізація (SYNC.md). JSON; помилка → { error, code, field } зі статусом.
 * Програма для Windows звертається з app://ebox — дозволяємо інші джерела (CORS): вхід лише токеном
 * у заголовку Authorization (не cookie), тож чужий сайт без токена нічого не зробить.
 */
import { promisify } from 'node:util'
import { brotliCompress, constants as zlibConstants, gzip } from 'node:zlib'

import * as auth from './auth.js'
import * as emailAuth from './email-auth.js'
import { startOutbox } from './outbox.js'
import { assertRate, clientIp, LIMITS, overLimit } from './login-guard.js'
import { listClientErrors, reportClientError, reportCsp } from './client-errors.js'
import * as members from './members.js'
import { ApiError } from './auth.js'
import { hasDb, migrate } from './db.js'
import * as sync from './sync.js'
import { adoptLegacyUnits, dropNetworkFops, fops } from './fops.js'
import * as cashierKeys from './cashier-keys.js'
import { kepDelete, kepOrgs, kepPeople, kepSave, kepSync } from './kep.js'
import { licenses } from './licenses.js'
import * as cash from './cash.js'
import { listJournal, unreadJournal } from './journal.js'
import { mailReceipt, publicReceiptById } from './ereceipt.js'
import { publicStats } from './public-stats.js'
import { barcodeNames } from './barcode-names.js'
import * as terminals from './terminals.js'
import * as tillPrint from './till-print.js'
import * as workplace from './workplace.js'
import * as push from './push.js'
import * as shiftNotices from './shift-notices.js'
import * as dayRequests from './day-requests.js'
import * as shiftSwaps from './shift-swaps.js'
import { fetchPhoto, missingPhotos, readRaw, restorePhoto, savePhoto, sendPhoto, startPhotoSweep } from './photos.js'
import { hasPhotoAdminKey } from './desktop.js'
import { startHousekeeping } from './housekeeping.js'

const MAX_BODY = 30 * 1024 * 1024 // старі фото товарів у записах (data-URL), поки пристрої не перевели їх у файли
// комп’ютер каси — лише посередник між телефоном і терміналом: працює й тоді, коли на ньому профіль «лише перегляд»
const TERMINAL_HOST = new Set(['POST /api/terminal/found', 'POST /api/terminal/take', 'POST /api/terminal/stage', 'POST /api/terminal/result', 'POST /api/terminal/print/take', 'POST /api/terminal/print/result'])
// і поза робочим часом / призупиненим: закрити вже відкриту зміну (автозакриття о 23:00, Z-звіт — інакше фіскальна зміна
// лишалась відкритою на ніч) і знайти чек (лише читання)
const ALWAYS_OPEN = new Set(['POST /api/cash/close', 'POST /api/cash/find-sale'])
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
    .then(() => dropNetworkFops())
    .then(() => adoptLegacyUnits())
    .then(() => {
      console.log('API: база готова')
      startPhotoSweep()
      startHousekeeping()
      startOutbox()
      shiftNotices.startShiftNotices()
      // зміни закриває сам сервер: за часом магазину або через 23 год (власник 2026-12-12)
      cash.startShiftAutoClose()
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

/*
 * Відповідь JSON — стиснута (рішення власника 2026-12-04: «сервер тоже должен очень быстро работать»): синхронізація
 * тисяч товарів — мегабайти тексту, стиснуті — у ~10 разів менше, тож на повільному інтернеті магазину приходять у рази
 * швидше. Brotli (браузер і програма для Windows) чи gzip; стискаємо в пулі потоків Node, сервер тим часом відповідає іншим.
 * Маленькі відповіді — як є (стискати довше, ніж передати).
 */
const COMPRESS_FROM = 1024
const brotliAsync = promisify(brotliCompress)
const gzipAsync = promisify(gzip)

function send(res, status, body) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...CORS }
  const json = JSON.stringify(body)
  const accept = String(res.req?.headers?.['accept-encoding'] ?? '')
  const br = /\bbr\b/.test(accept)
  if (json.length < COMPRESS_FROM || (!br && !/\bgzip\b/.test(accept))) {
    res.writeHead(status, headers)
    res.end(json)
    return
  }
  const raw = Buffer.from(json)
  const packed = br
    ? brotliAsync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 4, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length } })
    : gzipAsync(raw, { level: 6 })
  packed.then(
    (out) => {
      res.writeHead(status, { ...headers, 'Content-Encoding': br ? 'br' : 'gzip', Vary: 'Accept-Encoding', 'Content-Length': out.length })
      res.end(out)
    },
    () => {
      res.writeHead(status, headers)
      res.end(raw)
    }
  )
}

/** Обробити /api/*; true — оброблено. */
export async function handleApi(req, res, url) {
  if (!url.pathname.startsWith('/api/')) return false
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS)
    res.end()
    return true
  }
  // загальний ліміт з однієї адреси (аудит 2026-12-08): щедрий, лише проти «молотіння» сервера
  const ip = clientIp(req)
  if (overLimit(`api:${ip}`, LIMITS.apiPerIp)) return send(res, 429, { error: 'Забагато запитів. Спробуйте за хвилину.', code: 'TOO_MANY_REQUESTS' }), true
  try {
    if (!ready) throw new ApiError(503, 'Сервер даних ще не підключено')
    await ready
    const route = `${req.method} ${url.pathname}`
    // без входу
    if (route === 'POST /api/auth/register') return send(res, 200, await auth.register(await readBody(req, SMALL_BODY), clientIp(req))), true
    if (route === 'POST /api/auth/login') return send(res, 200, await auth.login(await readBody(req, SMALL_BODY), clientIp(req))), true
    if (route === 'GET /api/health') return send(res, 200, { ok: true }), true
    // електронний чек для покупця — без входу, за секретним publicId (server/ereceipt.js)
    if (req.method === 'GET' && url.pathname.startsWith('/api/public/receipt/')) {
      assertRate(`receipt:${clientIp(req)}`, 120, 60_000)
      let id = ''
      try {
        id = decodeURIComponent(url.pathname.slice('/api/public/receipt/'.length))
      } catch {
        id = ''
      }
      return send(res, 200, await publicReceiptById(id)), true
    }
    // живі цифри для головної — без входу, лише сумарні числа (server/public-stats.js); кеш 2 хв, 60 запитів за хвилину з адреси
    if (route === 'GET /api/public/stats') {
      if (overLimit(`public:${ip}`, LIMITS.publicPerIp)) throw new ApiError(429, 'Забагато запитів. Спробуйте за хвилину.', { code: 'TOO_MANY_REQUESTS' })
      return send(res, 200, await publicStats()), true
    }
    // загублені фото з резервної копії — з ключем адміністратора, без входу користувача (scripts/restore-photos.cjs)
    if (route === 'POST /api/photos/restore' || route === 'POST /api/photos/restore/missing') {
      if (!hasPhotoAdminKey(req)) return send(res, 401, { error: 'Потрібен ключ адміністратора', code: 'UNAUTHORIZED' }), true
      if (route === 'POST /api/photos/restore') return send(res, 200, await restorePhoto(await readRaw(req))), true
      return send(res, 200, await missingPhotos(await readBody(req, SMALL_BODY))), true
    }
    // фото товару за id (sha256) — без входу, щоб <img> працював (server/photos.js)
    if (req.method === 'GET' && url.pathname.startsWith('/api/photos/')) return await sendPhoto(req, res, url.pathname.slice('/api/photos/'.length), CORS), true
    // без входу й не для <img> — 60 за хвилину з адреси: запрошення, звіти про помилки, CSP (аудит 2026-12-08)
    if (['GET /api/members/invite', 'POST /api/members/join', 'POST /api/kep/link/info', 'POST /api/kep/link', 'POST /api/auth/verify', 'POST /api/auth/resend', 'POST /api/auth/forgot', 'POST /api/auth/reset/check', 'POST /api/auth/reset', 'POST /api/auth/email/undo', 'POST /api/client-errors', 'POST /api/client-errors/csp'].includes(route) && overLimit(`public:${ip}`, LIMITS.publicPerIp)) {
      throw new ApiError(429, 'Забагато запитів. Спробуйте за хвилину.', { code: 'TOO_MANY_REQUESTS' })
    }
    // код з листа, «Забули пароль?», «Це був не я» (server/email-auth.js) — без входу; ліміти листів — server/outbox.js
    if (route === 'POST /api/auth/verify') return send(res, 200, await emailAuth.verifyCode(await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/auth/resend') return send(res, 200, await emailAuth.resendCode(await readBody(req, SMALL_BODY), clientIp(req))), true
    if (route === 'POST /api/auth/forgot') return send(res, 200, await emailAuth.forgotPassword(await readBody(req, SMALL_BODY), clientIp(req))), true
    if (route === 'POST /api/auth/reset/check') return send(res, 200, await emailAuth.resetInfo(await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/auth/reset') return send(res, 200, await emailAuth.resetPassword(await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/auth/email/undo') return send(res, 200, await emailAuth.undoEmailChange(await readBody(req, SMALL_BODY))), true
    // посилання для нового працівника (без входу): хто він і куди кличуть → створити пароль (server/members.js)
    if (route === 'GET /api/members/invite') return send(res, 200, await members.inviteInfo(url.searchParams.get('token'))), true
    if (route === 'POST /api/members/join') return send(res, 200, await members.acceptInvite(await readBody(req, SMALL_BODY))), true
    // ключ касира за посиланням з листа (без входу): касир сам вибирає файл і вводить пароль (server/cashier-keys.js)
    if (route === 'POST /api/kep/link/info') return send(res, 200, await cashierKeys.linkInfo((await readBody(req, SMALL_BODY))?.token)), true
    if (route === 'POST /api/kep/link') return send(res, 200, await cashierKeys.linkUpload(await readBody(req))), true

    // звіти про помилки з пристроїв — і до входу (вхід, якщо є, додаємо до звіту)
    if (route === 'POST /api/client-errors') {
      const body = await readBody(req, SMALL_BODY)
      const maybe = req.headers.authorization ? await auth.authenticate(req).catch(() => null) : null
      return send(res, 200, await reportClientError(req, body, maybe)), true
    }
    if (route === 'POST /api/client-errors/csp') return send(res, 200, await reportCsp(req, await readBody(req, SMALL_BODY))), true

    const who = await auth.authenticate(req)
    if (overLimit(`user:${who.user.id}`, LIMITS.apiPerUser)) throw new ApiError(429, 'Забагато запитів. Спробуйте за хвилину.', { code: 'TOO_MANY_REQUESTS' })
    // у чужій мережі поза робочим часом / призупинено — там ЛИШЕ ПЕРЕГЛЯД (server/members.js): кожна відповідь каже,
    // де саме (заголовок { мережа → текст }), а зміни в такій мережі — помилка (body нижче, sync.push — по діях)
    who.restricted = await members.restrictionsOf(who.user)
    if (Object.keys(who.restricted).length) {
      // { мережа → текст } — уся мережа «лише перегляд»; { 'closed:мережа' → { text, ids } } — лише ці точки (робочий час по точках)
      res.setHeader(
        'X-EBox-Readonly',
        encodeURIComponent(JSON.stringify(Object.fromEntries(Object.entries(who.restricted).map(([id, r]) => (r.closed ? [`closed:${id}`, { text: r.message, ids: r.closed }] : [id, r.message])))))
      )
    }
    // тіло запиту зі змінами: мережа «лише перегляд» — відмова (комп’ютер каси для терміналу — посередник, працює)
    const body = async (limit) => {
      const data = await readBody(req, limit)
      const limited = !TERMINAL_HOST.has(route) && !ALWAYS_OPEN.has(route) && members.limitedAt(who.restricted, data?.networkId, data?.storeId ? [String(data.storeId)] : [])
      if (limited) throw new ApiError(403, limited.message, { code: limited.code })
      return data
    }
    // квиток для «живого» каналу (токен — лише в заголовку): підписаний, діє хвилину на будь-якій копії сервера
    // е-чек на пошту покупця — листом від EBox (server/ereceipt.js); 30 листів на годину з акаунта
    if (route === 'POST /api/ereceipt/mail') {
      assertRate(`ereceipt-mail:${who.user.id}`, 30, 60 * 60_000)
      return send(res, 200, await mailReceipt(await readBody(req, SMALL_BODY))), true
    }
    if (route === 'POST /api/sync/events-ticket') return send(res, 200, auth.issueEventsTicket(who)), true
    if (route === 'GET /api/sync/events') {
      await sync.events(req, res, who)
      return true
    }
    if (route === 'GET /api/client-errors') return send(res, 200, await listClientErrors(who)), true
    if (route === 'GET /api/me') return send(res, 200, { user: auth.toAccount(who.user), sessionId: who.sessionId }), true
    // люди мережі (server/members.js): посилання, призупинити / звільнити, вийти, запит «дозвольте працювати»
    if (route === 'POST /api/members/invite') return send(res, 200, await members.createInvite(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/members/invites') return send(res, 200, await members.listInvites(who, url)), true
    if (route === 'POST /api/members/invite/resend') return send(res, 200, await members.resendInvite(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/members/invite/cancel') return send(res, 200, await members.cancelInvite(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/members/status') return send(res, 200, await members.setMemberStatus(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/members/leave') return send(res, 200, await members.leaveNetwork(who, await readBody(req, SMALL_BODY))), true
    // «лише перегляд», але попросити дозволу можна
    if (route === 'POST /api/members/request') return send(res, 200, await members.sendAccessRequest(who, await readBody(req, SMALL_BODY))), true
    if (route === 'GET /api/members/request') return send(res, 200, await members.myAccessRequest(who, url)), true
    if (route === 'GET /api/members/requests') return send(res, 200, await members.listAccessRequests(who)), true
    if (route === 'POST /api/members/request/answer') return send(res, 200, await members.answerAccessRequest(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/auth/logout') return send(res, 200, (await auth.logout(who), { ok: true })), true
    if (route === 'POST /api/auth/profile') {
      const result = await auth.updateProfile(who, await body())
      // ім’я й фото — усім у мережах людини одразу («живий» канал), а не після перезапуску
      await sync.peopleChanged([who.user.id]).catch((err) => console.error('peopleChanged', err.message))
      return send(res, 200, result), true
    }
    // нова пошта: код на теперішню пошту (власник 2026-12-09), потім на нову → лише тоді змінюється
    if (route === 'POST /api/auth/email/start') return send(res, 200, await emailAuth.startEmailChange(who, await readBody(req, SMALL_BODY), clientIp(req))), true
    if (route === 'POST /api/auth/email/confirm') return send(res, 200, await emailAuth.confirmEmailChange(who, await readBody(req, SMALL_BODY), clientIp(req))), true
    if (route === 'POST /api/auth/password/start') return send(res, 200, await emailAuth.startPasswordChange(who, await readBody(req, SMALL_BODY), clientIp(req))), true
    if (route === 'POST /api/auth/password') return send(res, 200, await emailAuth.changePassword(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/auth/sessions') return send(res, 200, await auth.listSessions(who)), true
    if (route === 'POST /api/auth/device') return send(res, 200, await auth.trustDevice(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/auth/sessions/revoke') return send(res, 200, await auth.revokeSession(who, await body(SMALL_BODY))), true
    // фото товарів окремими файлами (server/photos.js)
    if (route === 'POST /api/photos') return send(res, 200, await savePhoto(who, await readRaw(req))), true
    if (route === 'POST /api/photos/missing') return send(res, 200, await missingPhotos(await body())), true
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
    // друк з мобільного пристрою на принтері каси (server/till-print.js)
    if (route === 'POST /api/terminal/print') return send(res, 200, await tillPrint.print(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/terminal/print') return send(res, 200, tillPrint.printState(who, url)), true
    if (route === 'POST /api/terminal/print/take') return send(res, 200, tillPrint.takePrint(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/print/result') return send(res, 200, tillPrint.printResult(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/find') return send(res, 200, await terminals.find(req, who, await body(SMALL_BODY))), true
    if (route === 'GET /api/terminal/find') return send(res, 200, await terminals.findResult(who, url)), true
    if (route === 'POST /api/terminal/pay') return send(res, 200, await terminals.pay(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/local-refund') return send(res, 200, await terminals.localRefund(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/local-refund/done') return send(res, 200, await terminals.localRefundDone(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/local-paid') return send(res, 200, await terminals.localPaid(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/terminal/job') return send(res, 200, await terminals.job(who, url)), true
    if (route === 'POST /api/terminal/cancel') return send(res, 200, await terminals.cancel(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/found') return send(res, 200, await terminals.found(req, who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/take') return send(res, 200, await terminals.take(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/stage') return send(res, 200, await terminals.stage(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/terminal/result') return send(res, 200, await terminals.result(who, await body(SMALL_BODY))), true
    // сповіщення про зміни й пуш на цей пристрій (server/shift-notices.js, push.js) — і поза робочим часом: саме тоді їх і вмикають
    if (route === 'GET /api/shift-notices') return send(res, 200, await shiftNotices.notices(who)), true
    if (route === 'POST /api/shift-notices/state') return send(res, 200, await shiftNotices.state(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/shift-notices/prefs') return send(res, 200, await shiftNotices.savePrefs(who, await readBody(req, SMALL_BODY))), true
    // запити на вихідний (server/day-requests.js) — теж поза робочим часом: захворіти можна й уночі
    if (route === 'GET /api/day-requests') return send(res, 200, { ...(await dayRequests.list(who)), swaps: await shiftSwaps.list(who) }), true
    if (route === 'POST /api/day-requests') return send(res, 200, await dayRequests.create(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/day-requests/answer') return send(res, 200, await dayRequests.answer(who, await readBody(req, SMALL_BODY))), true
    // підміна (server/shift-swaps.js): хто вільний, попросити, відповісти
    if (route === 'POST /api/shift-swaps/free') return send(res, 200, await shiftSwaps.free(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/shift-swaps') return send(res, 200, await shiftSwaps.create(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/shift-swaps/answer') return send(res, 200, await shiftSwaps.answer(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/push/subscribe') return send(res, 200, await push.subscribe(who, await readBody(req, SMALL_BODY))), true
    if (route === 'POST /api/push/unsubscribe') return send(res, 200, await push.unsubscribe(who, await readBody(req, SMALL_BODY))), true
    // «Моє робоче місце» (server/workplace.js)
    if (route === 'GET /api/workplace') return send(res, 200, await workplace.state(who, url)), true
    // як інші мережі називають товар з цим штрихкодом — лише підказка при створенні товару
    if (route === 'GET /api/barcode-names') {
      assertRate(`barcode-names:${who.user.id}`, 120, 60_000)
      return send(res, 200, await barcodeNames(who, url)), true
    }
    if (route === 'POST /api/workplace/start') return send(res, 200, await workplace.start(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/workplace/request') return send(res, 200, await workplace.request(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/workplace/notices') return send(res, 200, await workplace.notices(who)), true
    if (route === 'POST /api/workplace/answer') return send(res, 200, await workplace.answer(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/workplace/now') return send(res, 200, await workplace.now(who, url)), true
    if (route === 'GET /api/sync') return send(res, 200, await sync.pull(who, url)), true
    if (route === 'POST /api/sync/push') return send(res, 200, await sync.push(who, await body())), true
    // ключ КЕП акаунта (зашифрований на сервері; файл і пароль — лише власнику)
    if (route === 'GET /api/kep/orgs') return send(res, 200, await kepOrgs(who)), true
    if (route === 'GET /api/kep/people') return send(res, 200, await kepPeople(who, url)), true
    // запит ключа касира (власник) і «Ключ касира» у налаштуваннях працівника (server/cashier-keys.js)
    if (route === 'POST /api/kep/request') return send(res, 200, await cashierKeys.requestKey(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/kep/request/cancel') return send(res, 200, await cashierKeys.cancelRequest(who, await body(SMALL_BODY))), true
    if (route === 'GET /api/kep/mine') return send(res, 200, await cashierKeys.myRequests(who)), true
    if (route === 'POST /api/kep/mine') return send(res, 200, await cashierKeys.myUpload(who, await body())), true
    // каса на сервері (server/cash.js): зміни й чеки — сервер як єдиний «пристрій» ПРРО
    if (route === 'GET /api/cash/status') return send(res, 200, await cash.status(who, url)), true
    if (route === 'POST /api/cash/open') return send(res, 200, await cash.openShift(who, await body())), true
    if (route === 'POST /api/cash/find-sale') return send(res, 200, await cash.findSales(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/cash/check') return send(res, 200, await cash.checkReceiptDraft(who, await body())), true
    if (route === 'POST /api/cash/receipt') return send(res, 200, await cash.addReceipt(who, await body())), true
    if (route === 'POST /api/cash/service') return send(res, 200, await cash.serviceCash(who, await body())), true
    if (route === 'POST /api/cash/close') return send(res, 200, await cash.closeShift(who, await body())), true
    // організації (один ключ КЕП = одна організація): додає й видаляє лише власник бізнесу (server/kep.js)
    if (route === 'POST /api/kep') {
      const saved = await kepSave(who, await body())
      // старі каси з ДПС (до «Організацій») — цій організації, якщо вони її
      await adoptLegacyUnits(who.user.id).catch((err) => console.error('adoptLegacyUnits', err))
      return send(res, 200, saved), true
    }
    if (route === 'POST /api/kep/delete') return send(res, 200, await kepDelete(who, await body(SMALL_BODY))), true
    if (route === 'POST /api/kep/sync') return send(res, 200, await kepSync(who, await body(SMALL_BODY))), true
    // каси й касири організацій власника з ДПС (server/fops.js)
    if (route === 'POST /api/fops') return send(res, 200, await fops(who, await body(SMALL_BODY))), true
    // ліцензія магазину за номером — з витягу в кабінеті ДПС ключем організації (server/licenses.js)
    if (route === 'POST /api/licenses') return send(res, 200, await licenses(who, await body(SMALL_BODY))), true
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
