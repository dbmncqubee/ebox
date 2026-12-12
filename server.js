/**
 * Веб-сервер EBox (Railway та будь-який хостинг з Node.js 20+):
 *   - віддає зібрану програму з dist/ (npm run build), стискає gzip, кешує файли з хешем;
 *   - /dps-fs/* → https://fs.tax.gov.ua:8643/fs/* — фіскальний сервер ДПС не дозволяє запити
 *     прямо зі сторінки (немає CORS), тому вони йдуть через цей сервер (як dev-проксі у vite.config.js);
 *   - /desktop/* → оновлення програми для Windows: установник і latest.json — з бази (server/desktop.js, завантажує
 *     scripts/upload-desktop.cjs); поки в базі випуску немає — з папки updates/;
 *   - решта адрес → index.html (програма з HashRouter, але так надійніше).
 * Порт — з PORT (Railway задає сам), інакше 8080.
 */
import { createReadStream, existsSync, readdirSync, readFileSync, statSync, watchFile } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { brotliCompress, constants as zlibConstants, createGzip, gzip } from 'node:zlib'
import { createHash } from 'node:crypto'

import { handleApi, startApi } from './server/api.js'
import { authenticate } from './server/auth.js'
import { clientIp, LIMITS, overLimit } from './server/login-guard.js'
import { desktopLatest, handleDesktopUpload, loadDesktopLatest, onDesktopRelease, serveDesktopFile } from './server/desktop.js'
import { ocrFile, ocrType } from './server/ocr-files.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, 'dist')
// оновлення програми для Windows: latest.json і EBox-Setup-<версія>.exe (scripts/publish-desktop.cjs)
const updates = path.join(here, 'updates')
const PORT = Number(process.env.PORT) || 8080
const DPS = 'https://fs.tax.gov.ua:8643/fs'

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.exe': 'application/octet-stream',
}
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|wasm)|image\/svg)/

/** sha256 вбудованих скриптів index.html (тема до показу сторінки) — для CSP без 'unsafe-inline'. */
function inlineScriptHashes() {
  try {
    const html = readFileSync(path.join(root, 'index.html'), 'utf8')
    // браузер рахує геш тексту скрипту з переносами рядків LF (HTML так нормалізує CRLF), а dist збирається й на Windows
    return [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => `'sha256-${createHash('sha256').update(m[1].replace(/\r\n?/g, '\n')).digest('base64')}'`)
  } catch {
    return []
  }
}

/**
 * Політика вмісту (CSP), обов’язкова (аудит 2026-12-08; до того — «лише звіт»): лише свої скрипти, свої й перелічені адреси
 * для запитів; сторінку не можна вбудувати в чужий сайт, підмінити базову адресу, вставити плагін чи відправити форму кудись.
 * Порушення приходять у /api/client-errors/csp і в журнал сервера.
 */
const CSP_ENFORCED = [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval' ${inlineScriptHashes().join(' ')}`.trim(),
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  "img-src 'self' data: blob: https:",
  "media-src 'self' data: blob:",
  "connect-src 'self' https://api.coingecko.com https://bank.gov.ua https://fonts.googleapis.com https://fonts.gstatic.com ws://localhost:* ws://127.0.0.1:*",
  "worker-src 'self' blob:",
  "frame-ancestors 'self'",
  "base-uri 'self'",
  "object-src 'none'",
  "form-action 'self'",
  'report-uri /api/client-errors/csp',
].join('; ')

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
  // лише https протягом року (браузер сам не піде на http, навіть якщо адресу набрали без https)
  'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
  // камера — лише своя сторінка (сканер штрихкодів); мікрофон і геолокація не потрібні
  'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()',
  'Content-Security-Policy': CSP_ENFORCED,
}

/**
 * Запит до ДПС (аудит 2026-12-06): лише POST на /doc і /cmd (більше пристрої нічого не шлють), тіло — до 1 МБ (документ ДПС —
 * кілька КБ; раніше читалося без меж — кілька ГБ клали сервер), 30 с на відповідь. Відповідь — як бінарні дані в «пісочниці»:
 * чужий HTML / скрипт від ДПС не виконається на сторінці EBox.
 */
const DPS_PATHS = new Set(['/doc', '/cmd'])
const DPS_MAX_BODY = 1024 * 1024
async function proxyDps(req, res, rest) {
  const pathOnly = rest.split('?')[0]
  if (req.method !== 'POST' || !DPS_PATHS.has(pathOnly)) {
    res.writeHead(404, SECURITY_HEADERS)
    return res.end()
  }
  // лише з входом (аудит безпеки 2026-12-09): без нього будь-хто слав у ДПС що завгодно з адреси НАШОГО сервера — ДПС міг
  // заблокувати її, і зупинилась би фіскалізація в усіх магазинах. Програма для Windows іде в ДПС сама (electron/main.cjs)
  let who
  try {
    who = await authenticate(req)
  } catch {
    res.writeHead(401, SECURITY_HEADERS)
    return res.end()
  }
  // не більше LIMITS.dpsPerIp запитів за хвилину з однієї адреси (аудит 2026-12-08) і LIMITS.dpsPerUser — з одного акаунта
  if (overLimit(`dps:${clientIp(req)}`, LIMITS.dpsPerIp) || overLimit(`dps-user:${who.user.id}`, LIMITS.dpsPerUser)) {
    res.writeHead(429, { 'Retry-After': '60', ...SECURITY_HEADERS })
    return res.end()
  }
  try {
    const chunks = []
    let size = 0
    for await (const chunk of req) {
      size += chunk.length
      if (size > DPS_MAX_BODY) {
        res.writeHead(413, SECURITY_HEADERS)
        res.end()
        req.destroy()
        return
      }
      chunks.push(chunk)
    }
    const body = chunks.length ? Buffer.concat(chunks) : undefined
    const type = String(req.headers['content-type'] ?? '')
    const upstream = await fetch(DPS + rest, {
      method: 'POST',
      headers: { 'Content-Type': type === 'application/json' ? type : 'application/octet-stream' },
      body,
      signal: AbortSignal.timeout(30_000),
    })
    const data = Buffer.from(await upstream.arrayBuffer())
    const json = (upstream.headers.get('content-type') ?? '').includes('application/json')
    res.writeHead(upstream.status, {
      'Content-Type': json ? 'application/json; charset=utf-8' : 'application/octet-stream',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
      'Content-Security-Policy': 'sandbox',
    })
    res.end(data)
  } catch {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
    res.end('ДПС не відповідає')
  }
}

const brotliAsync = promisify(brotliCompress)
const gzipAsync = promisify(gzip)

/**
 * Файли збірки (assets/ — з хешем у назві, не змінюються) стискаємо ОДИН раз і тримаємо в пам’яті: brotli (на 15–20 %
 * менше за gzip) і gzip для старих браузерів. Раніше кожен запит стискав файл заново. Після старту — прогрів усіх.
 */
const packed = new Map() // файл → Promise<{ br, gz }>
function packedOf(file) {
  let job = packed.get(file)
  if (!job) {
    const raw = readFileSync(file)
    job = Promise.all([
      brotliAsync(raw, { params: { [zlibConstants.BROTLI_PARAM_QUALITY]: 11, [zlibConstants.BROTLI_PARAM_SIZE_HINT]: raw.length } }),
      gzipAsync(raw, { level: 9 }),
    ]).then(([br, gz]) => ({ br, gz }))
    job.catch(() => packed.delete(file))
    packed.set(file, job)
  }
  return job
}
/**
 * Прогрів — ПО ОДНОМУ файлу: стиснення brotli 11 важке, а пул потоків Node (4) спільний із входом (scrypt) і файлами;
 * усі файли разом займали його на перші хвилини після викладки, і вхід та сторінки гальмували.
 */
async function warmPacked() {
  const dir = path.join(root, 'assets')
  if (!existsSync(dir)) return
  for (const name of readdirSync(dir)) {
    if (COMPRESSIBLE.test(TYPES[path.extname(name).toLowerCase()] ?? '')) await packedOf(path.join(dir, name)).catch(() => {})
  }
}

/** Віддати стиснений файл збірки з пам’яті; false — браузер не приймає стиснення. */
async function sendPacked(req, res, file, headers) {
  const accept = req.headers['accept-encoding'] ?? ''
  const useBr = /\bbr\b/.test(accept)
  if (!useBr && !/\bgzip\b/.test(accept)) return false
  const { br, gz } = await packedOf(file)
  const body = useBr ? br : gz
  res.writeHead(200, { ...headers, 'Content-Encoding': useBr ? 'br' : 'gzip', Vary: 'Accept-Encoding', 'Content-Length': body.length })
  res.end(req.method === 'HEAD' ? undefined : body)
  return true
}

function sendFile(req, res, file) {
  const ext = path.extname(file).toLowerCase()
  const type = TYPES[ext] ?? 'application/octet-stream'
  // файли зі збірки мають хеш у назві — кешуємо надовго; index.html — щоразу свіжий
  const immutable = file.includes(`${path.sep}assets${path.sep}`)
  const headers = {
    'Content-Type': type,
    'Cache-Control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
    ...SECURITY_HEADERS,
  }
  if (immutable && COMPRESSIBLE.test(type)) {
    sendPacked(req, res, file, headers).then(
      (done) => {
        if (done) return
        res.writeHead(200, { ...headers, 'Content-Length': statSync(file).size })
        if (req.method === 'HEAD') return res.end()
        createReadStream(file).pipe(res)
      },
      () => {
        if (!res.headersSent) res.writeHead(500, SECURITY_HEADERS)
        res.end()
      }
    )
    return
  }
  const gzipNow = COMPRESSIBLE.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')
  if (gzipNow) {
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).pipe(createGzip()).pipe(res)
  } else {
    res.writeHead(200, { ...headers, 'Content-Length': statSync(file).size })
    if (req.method === 'HEAD') return res.end()
    createReadStream(file).pipe(res)
  }
}

/**
 * Файл розпізнавача (/ocr/<версія>/…, server/ocr-files.js): версія в адресі — кешуємо назавжди; скрипти стискаємо gzip на
 * льоту (без кешу в пам’яті: ~4 МБ кожен, тягнуть їх рідко — лише ті, хто фотографує накладну; далі браузер бере з кешу).
 */
function sendOcrFile(req, res, rest) {
  const file = rest === null ? null : ocrFile(rest)
  if (!file) {
    res.writeHead(404, SECURITY_HEADERS)
    return res.end()
  }
  const type = ocrType(file)
  const headers = { 'Content-Type': type, 'Cache-Control': 'public, max-age=31536000, immutable', ...SECURITY_HEADERS }
  if (type.startsWith('text/') && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')) {
    res.writeHead(200, { ...headers, 'Content-Encoding': 'gzip', Vary: 'Accept-Encoding' })
    if (req.method === 'HEAD') return res.end()
    return createReadStream(file).pipe(createGzip()).pipe(res)
  }
  res.writeHead(200, { ...headers, 'Content-Length': statSync(file).size })
  if (req.method === 'HEAD') return res.end()
  createReadStream(file).pipe(res)
}

/**
 * /desktop/events — «живий» канал для програми: одразу після підключення шле поточну версію
 * (event: version), далі — щойно latest.json зміниться. Новий випуск = новий деплой: старий сервер
 * зупиняється, програма за кілька секунд перепідключається до нового й одразу дізнається версію.
 * Кожні 25 с — «: ping», щоб проксі не рвав тихе з’єднання.
 */
const listeners = new Set()
/**
 * Випуск з папки updates/ — лише якщо сам установник теж там. Інакше (новий сервер, у базі випуску ще немає, а в
 * updates/ лишився старий latest.json без файлу) — випуску немає: кнопка «Завантажити» не веде на 404, програми не
 * шукають неіснуючу версію.
 */
function folderLatest() {
  try {
    const info = JSON.parse(readFileSync(path.join(updates, 'latest.json'), 'utf8'))
    return info?.file && existsSync(path.join(updates, path.basename(info.file))) ? info : null
  } catch {
    return null
  }
}
const latestVersion = () => {
  // випуск у базі (server/desktop.js) — головний; папка updates/ — лише поки його немає
  if (desktopLatest()) return desktopLatest().version
  return folderLatest()?.version || ''
}
let announced = latestVersion()
watchFile(path.join(updates, 'latest.json'), { interval: 5000 }, () => {
  const version = latestVersion()
  if (version === announced) return
  announced = version
  for (const send of listeners) send(version)
})
/**
 * Інтерфейс для програми (оновлення без установника): dist/web-manifest.json (scripts/web-manifest.cjs).
 * Новий деплой = новий сервер, тож читаємо раз при старті.
 */
const webManifestFile = path.join(root, 'web-manifest.json')
const webInfo = (() => {
  try {
    const { id, shell, builtAt } = JSON.parse(readFileSync(webManifestFile, 'utf8'))
    return { id, shell, builtAt }
  } catch {
    return null
  }
})()

// новий установник завантажено (scripts/upload-desktop.cjs) — програми дізнаються одразу, без деплою
onDesktopRelease((release) => {
  if (!release || release.version === announced) return
  announced = release.version
  for (const send of listeners) send(release.version)
})

function updateEvents(req, res) {
  // живих з’єднань без входу — не більше 5 000 (аудит 2026-12-06): тисячі відкритих каналів не з’їдають пам’ять сервера
  if (listeners.size >= 5000) {
    res.writeHead(503, { 'Retry-After': '60', ...SECURITY_HEADERS })
    return res.end()
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
    ...SECURITY_HEADERS,
  })
  const send = (version) => res.write(`event: version\ndata: ${JSON.stringify({ version })}\n\n`)
  res.write('retry: 10000\n\n')
  send(latestVersion())
  // і версія інтерфейсу — програма підтягне його без установника
  if (webInfo) res.write(`event: web\ndata: ${JSON.stringify(webInfo)}\n\n`)
  const ping = setInterval(() => res.write(': ping\n\n'), 25000)
  listeners.add(send)
  req.on('close', () => {
    clearInterval(ping)
    listeners.delete(send)
  })
}

startApi()
// випуск програми з бази — коли база готова (таблиці створює startApi); не вийшло — спробуємо ще
;(function loadRelease(attempt = 0) {
  loadDesktopLatest().then((release) => {
    if (release) announced = release.version
    else if (attempt < 20) setTimeout(() => loadRelease(attempt + 1), 3000)
  })
})()

/** Шлях з адреси без «%»-кодування; зіпсоване кодування («/%zz») — null, а не падіння всього сервера (аудит 2026-12-06). */
const decodePath = (value) => {
  try {
    return decodeURIComponent(value)
  } catch {
    return null
  }
}

// останній рубіж: необроблена помилка в запиті не вимикає сервер для всіх (Node 24 інакше завершує процес)
process.on('unhandledRejection', (err) => console.error('server: необроблена помилка', err?.message ?? err))

createServer(async (req, res) => {
  try {
    await handleRequest(req, res)
  } catch (err) {
    console.error('server: помилка запиту', String(err?.message ?? err).replace(/[\r\n]+/g, ' '))
    if (!res.headersSent) res.writeHead(400, SECURITY_HEADERS)
    res.end()
  }
}).listen(PORT, () => {
  console.log(`EBox: http://localhost:${PORT}`)
  warmPacked().catch(() => {})
})

async function handleRequest(req, res) {
  let url
  try {
    url = new URL(req.url ?? '/', 'http://localhost')
  } catch {
    res.writeHead(400, SECURITY_HEADERS)
    return res.end()
  }
  // акаунти й синхронізація даних (server/api.js, SYNC.md)
  if (url.pathname.startsWith('/api/')) return handleApi(req, res, url)
  if (url.pathname === '/desktop/events' && req.method === 'GET') return updateEvents(req, res)
  if (url.pathname === '/desktop/web.json' && (req.method === 'GET' || req.method === 'HEAD')) {
    if (!existsSync(webManifestFile)) {
      res.writeHead(404, SECURITY_HEADERS)
      return res.end()
    }
    res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', ...SECURITY_HEADERS })
    return req.method === 'HEAD' ? res.end() : createReadStream(webManifestFile).pipe(res)
  }
  if (url.pathname.startsWith('/dps-fs/')) {
    return proxyDps(req, res, url.pathname.slice('/dps-fs'.length) + url.search)
  }
  if (url.pathname.startsWith('/desktop/upload/')) return handleDesktopUpload(req, res, url, SECURITY_HEADERS)
  if (url.pathname === '/desktop/latest.json' && (req.method === 'GET' || req.method === 'HEAD')) {
    const info = (await loadDesktopLatest()) ?? folderLatest()
    res.writeHead(info ? 200 : 404, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', ...SECURITY_HEADERS })
    return res.end(req.method === 'HEAD' || !info ? undefined : JSON.stringify(info, null, 2))
  }
  if (url.pathname.startsWith('/desktop/') && url.pathname.endsWith('.exe') && (req.method === 'GET' || req.method === 'HEAD')) {
    try {
      const name = decodePath(url.pathname.slice('/desktop/'.length))
      if (name !== null && (await serveDesktopFile(req, res, name, SECURITY_HEADERS))) return
    } catch (err) {
      console.error('desktop: не вдалося віддати установник', err.message)
      res.writeHead(503, SECURITY_HEADERS)
      return res.end()
    }
  }
  if (url.pathname.startsWith('/desktop/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const decoded = decodePath(url.pathname.slice('/desktop'.length))
    const wanted = decoded === null ? '' : path.normalize(path.join(updates, decoded))
    if (wanted && wanted.startsWith(updates + path.sep) && existsSync(wanted) && statSync(wanted).isFile()) {
      // latest.json — завжди свіжий; установник — як є
      if (wanted.endsWith('.json')) {
        res.writeHead(200, { 'Content-Type': TYPES['.json'], 'Cache-Control': 'no-store', ...SECURITY_HEADERS })
        return req.method === 'HEAD' ? res.end() : createReadStream(wanted).pipe(res)
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': statSync(wanted).size, 'Cache-Control': 'public, max-age=31536000, immutable', ...SECURITY_HEADERS })
      return req.method === 'HEAD' ? res.end() : createReadStream(wanted).pipe(res)
    }
    res.writeHead(404, SECURITY_HEADERS)
    return res.end()
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, SECURITY_HEADERS)
    return res.end()
  }
  // розпізнавач тексту для приходу з фото накладної (server/ocr-files.js) — не з dist/, лише перелічені файли
  if (url.pathname.startsWith('/ocr/')) return sendOcrFile(req, res, decodePath(url.pathname.slice('/ocr/'.length)))
  // лише файли всередині dist/ (без «..»)
  const decoded = decodePath(url.pathname)
  const wanted = decoded === null ? '' : path.normalize(path.join(root, decoded))
  const file =
    wanted && wanted.startsWith(root + path.sep) && existsSync(wanted) && statSync(wanted).isFile() ? wanted : path.join(root, 'index.html')
  sendFile(req, res, file)
}
