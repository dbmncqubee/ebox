/**
 * Завантажити установник програми для Windows на сервер EBox — ОКРЕМО від деплою сайту (server/desktop.js).
 * Бере release/EBox-Setup-<версія з package.json>.exe, ріже на шматки по 4 МБ, шле по 3 одночасно; шматок не дійшов —
 * повтор (до 6 разів з паузою). Обірвалося посередині — запустіть ще раз: шматки, що вже на сервері, не шлються вдруге.
 * Кінець — сервер звіряє sha512, і всі встановлені EBox одразу бачать оновлення.
 *
 * Ключ — .claude/desktop-upload-token (той самий, що змінна DESKTOP_UPLOAD_TOKEN на Railway; у git і на сервер не йде).
 * Запуск: node scripts/upload-desktop.cjs [адреса сервера]   (за замовчуванням — робочий сервер)
 *         npm run release:desktop — зібрати й завантажити
 */
const crypto = require('node:crypto')
const fs = require('node:fs')
const path = require('node:path')

const root = path.join(__dirname, '..')
const { version } = require(path.join(root, 'package.json'))
const SERVER = (process.argv[2] || process.env.EBOX_SERVER || 'https://ebox.org.ua').replace(/\/+$/, '')
const CHUNK = 4 * 1024 * 1024
const PARALLEL = 3
const file = `EBox-Setup-${version}.exe`
const source = path.join(root, 'release', file)
const tokenFile = path.join(root, '.claude', 'desktop-upload-token')

if (!fs.existsSync(source)) {
  console.error(`Немає ${source} — спершу npm run dist:win`)
  process.exit(1)
}
if (!fs.existsSync(tokenFile)) {
  console.error(`Немає ключа ${tokenFile}`)
  process.exit(1)
}
const token = fs.readFileSync(tokenFile, 'utf8').trim()
const data = fs.readFileSync(source)
const sha512 = crypto.createHash('sha512').update(data).digest('base64')
// підпис випуску (electron/update-sign.cjs): нова програма ставить лише заверений нашим ключем установник
const { installerPayload, installerSigned } = require('../electron/update-sign.cjs')
const { KEY_FILE, sign } = require('./sign-key.cjs')
const signature = sign(installerPayload({ version, file, size: data.length, sha512 }))
if (!signature || !installerSigned({ version, file, size: data.length, sha512, signature })) {
  console.error(`Немає ключа підпису ${KEY_FILE} (або він не пасує до electron/update-sign.cjs) — без підпису програми оновлення не приймуть`)
  process.exit(1)
}
const chunks = Math.ceil(data.length / CHUNK)
const auth = { Authorization: `Bearer ${token}` }
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

async function call(method, route, body, headers = {}) {
  const res = await fetch(SERVER + route, { method, headers: { ...auth, ...headers }, body })
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {}
  if (!res.ok) throw Object.assign(new Error(json?.error || `HTTP ${res.status}`), { status: res.status })
  return json
}

async function retry(what, fn) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn()
    } catch (err) {
      if (attempt >= 6 || err.status === 401 || err.status === 400) throw new Error(`${what}: ${err.message}`)
      await wait(1000 * attempt * attempt)
    }
  }
}

;(async () => {
  console.log(`${file} · ${(data.length / 1048576).toFixed(1)} МБ · ${chunks} шматків → ${SERVER}`)
  const start = await retry('початок', () =>
    call('POST', '/desktop/upload/start', JSON.stringify({ version, file, size: data.length, sha512, chunks, signature }), { 'Content-Type': 'application/json' })
  )
  if (start.ready) {
    console.log('Цей установник уже на сервері — нічого не робимо')
    return
  }
  const have = new Set(start.have)
  const todo = [...Array(chunks).keys()].filter((n) => !have.has(n))
  let done = chunks - todo.length
  const t0 = Date.now()
  const worker = async () => {
    for (let n = todo.shift(); n !== undefined; n = todo.shift()) {
      const part = data.subarray(n * CHUNK, Math.min(data.length, (n + 1) * CHUNK))
      const sum = crypto.createHash('sha256').update(part).digest('hex')
      await retry(`шматок ${n}`, () => call('PUT', `/desktop/upload/chunk?file=${encodeURIComponent(file)}&n=${n}`, part, { 'Content-Type': 'application/octet-stream', 'X-Chunk-Sha256': sum }))
      done++
      process.stdout.write(`\r${done}/${chunks} шматків · ${((Date.now() - t0) / 1000).toFixed(0)} с   `)
    }
  }
  await Promise.all(Array.from({ length: PARALLEL }, worker))
  process.stdout.write('\n')
  const fin = await retry('перевірка', () => call('POST', '/desktop/upload/finish', JSON.stringify({ file }), { 'Content-Type': 'application/json' }))
  console.log(`Готово: на сервері ${fin.latest.version} (${fin.latest.file}), sha512 збігся`)
})().catch((err) => {
  console.error('\nНе вдалося:', err.message, '\nЗапустіть ще раз — продовжить з того місця')
  process.exit(1)
})
