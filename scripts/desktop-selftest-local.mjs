/**
 * Перевірка установника в базі на ЦЬОМУ комп’ютері (PGlite у пам’яті + server.js на 8199, Railway не зачіпається):
 * без ключа — 401; завантаження шматками (scripts/upload-desktop.cjs) → latest.json з бази → файл повністю і Range →
 * sha512 збігається; повторний запуск — «уже на сервері».
 * Запуск: node scripts/desktop-selftest-local.mjs   (потрібен release/EBox-Setup-<версія>.exe)
 */
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { existsSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import { PGLiteSocketServer } from '@electric-sql/pglite-socket'

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..')
const { installerSigned, webSigned } = createRequire(import.meta.url)('../electron/update-sign.cjs')
const { version } = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'))
const exe = path.join(root, 'release', `EBox-Setup-${version}.exe`)
if (!existsSync(exe)) {
  console.error(`Немає ${exe}`)
  process.exit(1)
}
const DB_PORT = 55439
const PORT = 8199
const BASE = `http://localhost:${PORT}`
const db = await PGlite.create()
const sockets = new PGLiteSocketServer({ db, port: DB_PORT, host: '127.0.0.1', maxConnections: 30 })
await sockets.start()
// окремий тестовий ключ (справжній .claude/desktop-upload-token не чіпаємо): тимчасово підмінюємо файл ключа
const tokenFile = path.join(root, '.claude', 'desktop-upload-token')
const saved = existsSync(tokenFile) ? readFileSync(tokenFile) : null
const token = randomBytes(32).toString('base64url')
writeFileSync(tokenFile, token)
const server = spawn(process.execPath, ['server.js'], {
  cwd: root,
  env: { ...process.env, PORT: String(PORT), DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${DB_PORT}/postgres`, DESKTOP_UPLOAD_TOKEN: token },
  stdio: ['ignore', 'ignore', 'inherit'],
})
/** Запустити scripts/upload-desktop.cjs і дочекатися (НЕ spawnSync: база PGlite живе в цьому ж процесі). */
const upload = () =>
  new Promise((resolve) => {
    const child = spawn(process.execPath, ['scripts/upload-desktop.cjs', BASE], { cwd: root })
    let stdout = ''
    child.stdout.on('data', (d) => (stdout += d))
    child.stderr.on('data', (d) => (stdout += d))
    child.on('exit', (status) => resolve({ status, stdout }))
  })
let failed = 0
const check = (name, ok) => {
  if (!ok) failed++
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${name}`)
}
const finish = async () => {
  server.kill()
  if (saved) writeFileSync(tokenFile, saved)
  else rmSync(tokenFile, { force: true })
  await sockets.stop()
  await db.close()
  console.log(failed ? `\n${failed} перевірок не пройшло` : '\nУсе гаразд')
  process.exit(failed ? 1 : 0)
}
try {
  for (let i = 0; i < 50; i++) {
    try {
      await fetch(BASE + '/desktop/latest.json')
      break
    } catch {
      await new Promise((r) => setTimeout(r, 300))
    }
  }
  await new Promise((r) => setTimeout(r, 1500))
  const no = await fetch(BASE + '/desktop/upload/start', { method: 'POST', body: '{}' })
  check('без ключа — 401', no.status === 401)
  const bad = await fetch(BASE + '/desktop/upload/start', { method: 'POST', headers: { Authorization: 'Bearer ' + 'x'.repeat(43) }, body: '{}' })
  check('чужий ключ — 401', bad.status === 401)

  const up = await upload()
  console.log(up.stdout.trim().split(/\r|\n/).filter(Boolean).slice(-2).join('\n'))
  check('завантаження пройшло', up.status === 0)

  const latest = await (await fetch(BASE + '/desktop/latest.json')).json()
  const data = readFileSync(exe)
  const sha512 = createHash('sha512').update(data).digest('base64')
  check(`latest.json з бази: ${latest.version}`, latest.version === version && latest.sha512 === sha512 && latest.size === data.length)
  // підпис (electron/update-sign.cjs) — так само, як перевіряє програма перед установкою
  check('latest.json підписано нашим ключем', installerSigned(latest))
  check('підміна версії / sha512 — підпис не пасує', !installerSigned({ ...latest, version: '9.9.9' }) && !installerSigned({ ...latest, sha512: sha512.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')) }))
  const web = await (await fetch(BASE + '/desktop/web.json')).json()
  check(`web.json підписано (${web.id})`, webSigned(web))
  const forged = { ...web, files: web.files.map((f, i) => (i ? f : { ...f, sha256: '0'.repeat(64) })) }
  check('підміна файлу інтерфейсу / старіший builtAt — підпис не пасує', !webSigned(forged) && !webSigned({ ...web, builtAt: '2099-01-01T00:00:00.000Z' }))

  const full = Buffer.from(await (await fetch(`${BASE}/desktop/${latest.file}`)).arrayBuffer())
  check('файл повністю, sha512 збігся', createHash('sha512').update(full).digest('base64') === sha512)
  const part = await fetch(`${BASE}/desktop/${latest.file}`, { headers: { Range: 'bytes=1000-1999' } })
  const partBody = Buffer.from(await part.arrayBuffer())
  check('Range 206 і правильні байти', part.status === 206 && partBody.equals(data.subarray(1000, 2000)))
  const head = await fetch(`${BASE}/desktop/${latest.file}`, { method: 'HEAD' })
  check('HEAD — розмір', Number(head.headers.get('content-length')) === data.length)

  const again = await upload()
  check('повторно — «уже на сервері»', again.status === 0 && /уже на сервері/.test(again.stdout))
  const missing = await fetch(`${BASE}/desktop/EBox-Setup-0.0.1.exe`)
  check('чужий файл — 404', missing.status === 404)
} catch (err) {
  failed++
  console.error(err)
}
await finish()
