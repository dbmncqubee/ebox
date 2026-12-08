/**
 * Установник програми для Windows — у базі (не в деплої сайту). Раніше EBox-Setup-*.exe (110+ МБ) їхав разом із
 * кожним `railway up`, і завантаження зривалося. Тепер сайт викладається окремо, а установник — окремо
 * (scripts/upload-desktop.cjs) шматками по 4 МБ з повторами; випуск програми не потребує деплою.
 *
 *   GET  /desktop/latest.json            — { version, file, size, sha512, date } останнього завершеного випуску
 *   GET  /desktop/EBox-Setup-<v>.exe     — сам установник (з підтримкою Range — браузер може докачати)
 *   POST /desktop/upload/start           — { version, file, size, sha512, chunks } — почати (або почати заново)
 *   PUT  /desktop/upload/chunk?file=&n=  — шматок n (сирі байти, ≤ 8 МБ); повтор того ж шматка — без шкоди
 *   POST /desktop/upload/finish          — { file }: перевірка кількості шматків і sha512 → стає останнім випуском,
 *                                          старі випуски стираються, програми дізнаються про версію одразу (/desktop/events)
 * Завантаження — лише з ключем DESKTOP_UPLOAD_TOKEN (змінна Railway; локально — .claude/desktop-upload-token).
 * Поки в базі випуску немає — як раніше, з папки updates/ (server.js).
 * Віддаємо з тимчасової копії на диску сервера (os.tmpdir): з бази читаємо раз на файл.
 */
import { createHash, timingSafeEqual } from 'node:crypto'
import { createReadStream, createWriteStream, existsSync, mkdirSync, renameSync, rmSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { hasDb, pool } from './db.js'

const MAX_CHUNK = 8 * 1024 * 1024
const MAX_SIZE = 1024 * 1024 * 1024
const FILE_RE = /^EBox-Setup-[0-9A-Za-z.\-]+\.exe$/
const cacheDir = path.join(os.tmpdir(), 'ebox-desktop')

let latest = null // { version, file, size, sha512, date } — останній завершений випуск з бази
let loaded = null
const changeListeners = new Set()

/** Підписатися на новий випуск (server.js шле версію програмам через /desktop/events). */
export function onDesktopRelease(fn) {
  changeListeners.add(fn)
}

/** Останній випуск з бази (або null — тоді server.js бере updates/latest.json). */
export function desktopLatest() {
  return latest
}

export function loadDesktopLatest() {
  if (!hasDb) return Promise.resolve(null)
  loaded ??= pool
    .query("SELECT version, file, size, sha512, signature, created_at FROM desktop_releases WHERE status = 'ready' ORDER BY finished_at DESC LIMIT 1")
    .then(({ rows }) => {
      const r = rows[0]
      latest = r ? { version: r.version, file: r.file, size: Number(r.size), sha512: r.sha512, date: r.created_at.toISOString(), ...(r.signature ? { signature: r.signature } : {}) } : null
      return latest
    })
    .catch((err) => {
      loaded = null
      console.error('desktop: не вдалося прочитати випуск', err.message)
      return null
    })
  return loaded
}

const json = (res, status, body, headers) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers })
  res.end(JSON.stringify(body))
}

/**
 * Запит із ключем фото-адміністратора (PHOTO_ADMIN_TOKEN) — повернення загублених фото (server/photos.js). Окремий від
 * ключа завантаження програми DESKTOP_UPLOAD_TOKEN (аудит 2026-12-08): витік одного не відкриває іншого.
 */
export const hasPhotoAdminKey = (req) => authorized(req, 'PHOTO_ADMIN_TOKEN')

function authorized(req, name = 'DESKTOP_UPLOAD_TOKEN') {
  const secret = process.env[name] || ''
  if (secret.length < 32) return false
  const given = String(req.headers.authorization ?? '').replace(/^Bearer\s+/i, '')
  const a = createHash('sha256').update(given).digest()
  const b = createHash('sha256').update(secret).digest()
  return timingSafeEqual(a, b)
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const parts = []
    let size = 0
    req.on('data', (part) => {
      size += part.length
      if (size > limit) {
        reject(Object.assign(new Error('Завеликий шматок'), { status: 413 }))
        req.destroy()
        return
      }
      parts.push(part)
    })
    req.on('end', () => resolve(Buffer.concat(parts)))
    req.on('error', reject)
  })
}

/** Записати файл випуску з бази на диск сервера (шматок за шматком), рахуючи sha512. */
async function materialize(file) {
  mkdirSync(cacheDir, { recursive: true })
  const target = path.join(cacheDir, file)
  const tmp = `${target}.${process.pid}.part`
  const hash = createHash('sha512')
  const out = createWriteStream(tmp)
  try {
    const { rows } = await pool.query('SELECT max(n) AS last FROM desktop_chunks WHERE file = $1', [file])
    const last = rows[0]?.last
    if (last == null) throw new Error('немає шматків')
    for (let n = 0; n <= last; n++) {
      const chunk = (await pool.query('SELECT data FROM desktop_chunks WHERE file = $1 AND n = $2', [file, n])).rows[0]?.data
      if (!chunk) throw new Error(`бракує шматка ${n}`)
      hash.update(chunk)
      if (!out.write(chunk)) await new Promise((r) => out.once('drain', r))
    }
    await new Promise((resolve, reject) => out.end((err) => (err ? reject(err) : resolve())))
    renameSync(tmp, target)
    return { path: target, sha512: hash.digest('base64'), size: statSync(target).size }
  } catch (err) {
    out.destroy()
    rmSync(tmp, { force: true })
    throw err
  }
}

const pending = new Map()
/** Шлях до готової копії файлу на диску (з бази — раз). */
function cached(release) {
  const target = path.join(cacheDir, release.file)
  if (existsSync(target) && statSync(target).size === release.size) return Promise.resolve(target)
  if (!pending.has(release.file)) {
    pending.set(
      release.file,
      materialize(release.file)
        .then((r) => r.path)
        .finally(() => pending.delete(release.file))
    )
  }
  return pending.get(release.file)
}

/** Віддати установник (повністю або Range). true — відповідь надіслано; false — у базі такого файлу немає. */
export async function serveDesktopFile(req, res, file, headers) {
  await loadDesktopLatest()
  if (!latest || latest.file !== file) return false
  const full = await cached(latest)
  const size = latest.size
  const base = { 'Content-Type': 'application/octet-stream', 'Accept-Ranges': 'bytes', 'Cache-Control': 'public, max-age=31536000, immutable', 'Content-Disposition': `attachment; filename="${file}"`, ...headers }
  const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''))
  if (range && (range[1] || range[2])) {
    let start = range[1] ? Number(range[1]) : size - Number(range[2])
    let end = range[1] && range[2] ? Number(range[2]) : size - 1
    if (start < 0) start = 0
    if (end >= size) end = size - 1
    if (start > end) {
      res.writeHead(416, { 'Content-Range': `bytes */${size}`, ...headers })
      res.end()
      return true
    }
    res.writeHead(206, { ...base, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}` })
    if (req.method === 'HEAD') res.end()
    else createReadStream(full, { start, end }).pipe(res)
    return true
  }
  res.writeHead(200, { ...base, 'Content-Length': size })
  if (req.method === 'HEAD') res.end()
  else createReadStream(full).pipe(res)
  return true
}

/** POST/PUT /desktop/upload/* — завантаження нового випуску (лише з ключем). */
export async function handleDesktopUpload(req, res, url, headers) {
  if (!hasDb) return json(res, 503, { error: 'Немає бази' }, headers)
  if (!authorized(req)) return json(res, 401, { error: 'Потрібен ключ завантаження' }, headers)
  try {
    const step = url.pathname.slice('/desktop/upload/'.length)
    if (step === 'start' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}')
      const { version, file, size, sha512, chunks } = body
      // підпис перевіряє сама програма (electron/update-sign.cjs); тут — лише щоб не зберегти сміття
      const signature = typeof body.signature === 'string' && /^[A-Za-z0-9+/=]{1,200}$/.test(body.signature) ? body.signature : null
      if (!FILE_RE.test(String(file)) || !/^[0-9A-Za-z.\-]{1,32}$/.test(String(version))) return json(res, 400, { error: 'Неправильна назва чи версія' }, headers)
      if (!(Number.isInteger(size) && size > 0 && size <= MAX_SIZE) || !(Number.isInteger(chunks) && chunks > 0 && chunks <= 1024) || typeof sha512 !== 'string')
        return json(res, 400, { error: 'Неправильний розмір' }, headers)
      // той самий файл із тим самим вмістом — продовжуємо (шматки, що вже є, не шлемо вдруге)
      const { rows } = await pool.query('SELECT sha512, size, status FROM desktop_releases WHERE file = $1', [file])
      const same = rows[0] && rows[0].sha512 === sha512 && Number(rows[0].size) === size
      if (!same) {
        await pool.query('DELETE FROM desktop_chunks WHERE file = $1', [file])
        await pool.query(
          `INSERT INTO desktop_releases (file, version, size, sha512, chunks, signature, status) VALUES ($1, $2, $3, $4, $5, $6, 'uploading')
           ON CONFLICT (file) DO UPDATE SET version = $2, size = $3, sha512 = $4, chunks = $5, signature = $6, status = 'uploading', created_at = now(), finished_at = NULL`,
          [file, version, size, sha512, chunks, signature]
        )
      } else if (signature) {
        // той самий установник, підписаний уже зараз (випущений до підпису) — лише додаємо підпис
        await pool.query('UPDATE desktop_releases SET signature = $2 WHERE file = $1', [file, signature])
        if (rows[0].status === 'ready') {
          loaded = null
          await loadDesktopLatest()
        }
      }
      const have = (await pool.query('SELECT n FROM desktop_chunks WHERE file = $1', [file])).rows.map((r) => r.n)
      return json(res, 200, { ok: true, have, ready: same && rows[0].status === 'ready' }, headers)
    }
    if (step === 'chunk' && req.method === 'PUT') {
      const file = url.searchParams.get('file') ?? ''
      const n = Number(url.searchParams.get('n'))
      const rel = (await pool.query('SELECT chunks FROM desktop_releases WHERE file = $1', [file])).rows[0]
      if (!rel || !Number.isInteger(n) || n < 0 || n >= rel.chunks) return json(res, 400, { error: 'Невідомий шматок' }, headers)
      const data = await readBody(req, MAX_CHUNK)
      const sum = req.headers['x-chunk-sha256']
      if (sum && createHash('sha256').update(data).digest('hex') !== sum) return json(res, 422, { error: 'Шматок пошкоджено в дорозі' }, headers)
      await pool.query('INSERT INTO desktop_chunks (file, n, data) VALUES ($1, $2, $3) ON CONFLICT (file, n) DO UPDATE SET data = $3', [file, n, data])
      return json(res, 200, { ok: true }, headers)
    }
    if (step === 'finish' && req.method === 'POST') {
      const { file } = JSON.parse((await readBody(req, 64 * 1024)).toString('utf8') || '{}')
      const rel = (await pool.query('SELECT * FROM desktop_releases WHERE file = $1', [String(file ?? '')])).rows[0]
      if (!rel) return json(res, 404, { error: 'Немає такого випуску' }, headers)
      const count = Number((await pool.query('SELECT count(*) AS c FROM desktop_chunks WHERE file = $1', [rel.file])).rows[0].c)
      if (count !== rel.chunks) return json(res, 409, { error: `Отримано ${count} з ${rel.chunks} шматків` }, headers)
      rmSync(path.join(cacheDir, rel.file), { force: true })
      const copy = await materialize(rel.file)
      if (copy.sha512 !== rel.sha512 || copy.size !== Number(rel.size)) {
        rmSync(copy.path, { force: true })
        return json(res, 422, { error: 'Файл не збігся (sha512) — завантажте ще раз' }, headers)
      }
      await pool.query("UPDATE desktop_releases SET status = 'ready', finished_at = now() WHERE file = $1", [rel.file])
      // старі випуски — геть (лишається тільки новий)
      const old = (await pool.query('SELECT file FROM desktop_releases WHERE file <> $1', [rel.file])).rows.map((r) => r.file)
      if (old.length) {
        await pool.query('DELETE FROM desktop_chunks WHERE file = ANY($1)', [old])
        await pool.query('DELETE FROM desktop_releases WHERE file = ANY($1)', [old])
        for (const f of old) rmSync(path.join(cacheDir, f), { force: true })
      }
      loaded = null
      await loadDesktopLatest()
      for (const fn of changeListeners) fn(latest)
      return json(res, 200, { ok: true, latest }, headers)
    }
    return json(res, 404, { error: 'Невідомий крок' }, headers)
  } catch (err) {
    console.error('desktop upload:', err.message)
    return json(res, err.status || 500, { error: err.status ? err.message : 'Помилка сервера' }, headers)
  }
}
