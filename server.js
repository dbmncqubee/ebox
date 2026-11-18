/**
 * Веб-сервер EBox (Railway та будь-який хостинг з Node.js 20+):
 *   - віддає зібрану програму з dist/ (npm run build), стискає gzip, кешує файли з хешем;
 *   - /dps-fs/* → https://fs.tax.gov.ua:8643/fs/* — фіскальний сервер ДПС не дозволяє запити
 *     прямо зі сторінки (немає CORS), тому вони йдуть через цей сервер (як dev-проксі у vite.config.js);
 *   - /desktop/* → папка updates/: оновлення програми для Windows (latest.json і установник);
 *   - решта адрес → index.html (програма з HashRouter, але так надійніше).
 * Порт — з PORT (Railway задає сам), інакше 8080.
 */
import { createReadStream, existsSync, readFileSync, statSync, watchFile } from 'node:fs'
import { createServer } from 'node:http'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createGzip } from 'node:zlib'

import { handleApi, startApi } from './server/api.js'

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
  '.map': 'application/json; charset=utf-8',
  '.exe': 'application/octet-stream',
}
const COMPRESSIBLE = /^(text\/|application\/(json|javascript|wasm)|image\/svg)/

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
}

/** Запит до ДПС: метод, тіло й тип вмісту — як є; відповідь — як є. */
async function proxyDps(req, res, rest) {
  try {
    const chunks = []
    for await (const chunk of req) chunks.push(chunk)
    const body = chunks.length ? Buffer.concat(chunks) : undefined
    const upstream = await fetch(DPS + rest, {
      method: req.method,
      headers: { 'Content-Type': req.headers['content-type'] ?? 'application/octet-stream' },
      body: req.method === 'GET' || req.method === 'HEAD' ? undefined : body,
    })
    const data = Buffer.from(await upstream.arrayBuffer())
    res.writeHead(upstream.status, {
      'Content-Type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'Cache-Control': 'no-store',
      ...SECURITY_HEADERS,
    })
    res.end(data)
  } catch {
    res.writeHead(502, { 'Content-Type': 'text/plain; charset=utf-8', ...SECURITY_HEADERS })
    res.end('ДПС не відповідає')
  }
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
  const gzip = COMPRESSIBLE.test(type) && /\bgzip\b/.test(req.headers['accept-encoding'] ?? '')
  if (gzip) {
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
 * /desktop/events — «живий» канал для програми: одразу після підключення шле поточну версію
 * (event: version), далі — щойно latest.json зміниться. Новий випуск = новий деплой: старий сервер
 * зупиняється, програма за кілька секунд перепідключається до нового й одразу дізнається версію.
 * Кожні 25 с — «: ping», щоб проксі не рвав тихе з’єднання.
 */
const listeners = new Set()
const latestVersion = () => {
  try {
    return JSON.parse(readFileSync(path.join(updates, 'latest.json'), 'utf8')).version || ''
  } catch {
    return ''
  }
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

function updateEvents(req, res) {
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

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost')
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
  if (url.pathname.startsWith('/desktop/') && (req.method === 'GET' || req.method === 'HEAD')) {
    const wanted = path.normalize(path.join(updates, decodeURIComponent(url.pathname.slice('/desktop'.length))))
    if (wanted.startsWith(updates + path.sep) && existsSync(wanted) && statSync(wanted).isFile()) {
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
  // лише файли всередині dist/ (без «..»)
  const wanted = path.normalize(path.join(root, decodeURIComponent(url.pathname)))
  const file =
    wanted.startsWith(root + path.sep) && existsSync(wanted) && statSync(wanted).isFile() ? wanted : path.join(root, 'index.html')
  sendFile(req, res, file)
}).listen(PORT, () => {
  console.log(`EBox: http://localhost:${PORT}`)
})
